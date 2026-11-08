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
  it("shows every standard race, directed live tensions, and unrest on the diagonal", () => {
    const view = tensionTableView(observation());
    expect(tensionRaces).toEqual(["Human", "Centauri", "Narn", "Minbari", "Non-Aligned"]);
    expect(view.cells).toHaveLength(5);
    expect(view.cells.every(row => row.length === 5)).toBe(true);
    expect(view.cells[0][2]).toBe("5");
    expect(view.cells[2][0]).toBe("1");
    expect(view.cells[0][0]).toBe("3");
    expect(view.cells[2][2]).toBe("4");
    expect(view.description).toContain("Drakh-controlled Narn: unrest 4");
  });

  it("uses labeled printed starting values for inactive races and the preview", () => {
    const view = tensionTableView();
    expect(view.cells).toEqual([
      ["1", "1", "2", "3", "2"],
      ["1", "1", "4", "2", "2"],
      ["2", "4", "1", "2", "2"],
      ["3", "2", "2", "1", "2"],
      ["2", "2", "2", "2", "2"],
    ]);
    expect(view.description).toContain("Inactive races show starting values");
  });

  it("preserves separate faction unrest and civil-war directional values on updates", () => {
    const input = observation();
    input.factions.push({ factionId: "earth-two", race: "Human", displayName: "Other Earth", unrest: 2 } as SeatObservation["factions"][number]);
    input.tensions = [{ from: "earth", to: "drakh-narn", value: 4 }, { from: "earth-two", to: "drakh-narn", value: 1 }];
    expect(tensionTableView(input).cells[0][0]).toBe("3/2");
    expect(tensionTableView(input).cells[0][2]).toBe("4/1");
    input.factions[0].unrest = 5;
    input.tensions[0].value = 2;
    const updated = tensionTableView(input);
    expect(updated.cells[0][0]).toBe("5/2");
    expect(updated.cells[0][2]).toBe("2/1");
    expect(updated.description).toContain("earth toward drakh-narn: 2");
  });

  it("leaves space above the first influence marker for the full tension grid", () => {
    for (const [width, height] of [[1024, 600], [1280, 720], [1920, 1080]]) {
      for (const preset of ["low", "medium", "high"] as const) {
        const camera = frameCamera(preset, width / height, 292 / width);
        const slot = influenceColumnSlot(0, camera, width, height);
        const center = projectNdc(slot.position, camera);
        const top = (1 - center.y - slot.halfHeightNdc) * height / 2;
        expect(top).toBeGreaterThan(244);
      }
    }
  });
});
