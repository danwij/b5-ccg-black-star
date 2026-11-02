import { describe, expect, it } from "vitest";
import { NullEngine, Scene } from "@babylonjs/core";
import { InfluenceCrystals, crystalLabel, crystalSlots, type CrystalInfluence } from "./influence-crystals";

const value: CrystalInfluence = { seatId: "you", name: "You", seat: "player", rating: 10, available: 10, applied: 0, temporary: 0 };

describe("board influence memory crystals", () => {
  it("represents every available and spent point, with separate temporary crystals and available/total numbers", () => {
    const current = { ...value, available: 7, applied: 3, temporary: 2 };
    const slots = crystalSlots(current);
    expect(slots.filter(slot => slot.spent)).toHaveLength(3);
    expect(slots.filter(slot => !slot.spent && !slot.temporary)).toHaveLength(7);
    expect(slots.filter(slot => slot.temporary)).toHaveLength(2);
    expect(crystalLabel(current)).toContain("7/10  +2 temp");
    expect(crystalSlots({ ...current, seat: "opponent" })[0]!.position.x).toBe(-slots[0]!.position.x);
  });

  it("moves the same crystal to spent and back, without restarting on duplicate updates", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const crystals = new InfluenceCrystals(scene, "reduced", false);
    try {
      crystals.sync([value], false);
      const token = scene.getMeshByName("memory-crystal:you:0")!;
      const initial = token.position.clone();
      const spent = { ...value, available: 7, applied: 3 };
      crystals.sync([spent], false);
      expect(token.position.equals(initial)).toBe(true);
      expect(token.material!.name).toBe("memory-crystal-spent");
      crystals.update(250, false);
      expect(token.position.equals(initial)).toBe(false);
      crystals.sync([spent], false);
      crystals.update(250, false);
      expect(token.position.subtract(crystalSlots(spent)[0]!.position).length()).toBeLessThan(0.00001);
      crystals.sync([value], false);
      crystals.update(500, false);
      expect(scene.getMeshByName("memory-crystal:you:0")).toBe(token);
      expect(token.position.subtract(initial).length()).toBeLessThan(0.00001);
      expect(token.material!.name).toBe("memory-crystal-lit");
      expect(scene.meshes).toHaveLength(10);
    } finally { crystals.dispose(); scene.dispose(); engine.dispose(); }
  });

  it("settles reduced-motion updates immediately and removes departed seats and lost influence", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const crystals = new InfluenceCrystals(scene, "reduced", false);
    try {
      crystals.sync([value], false);
      const changed = { ...value, available: 3, applied: 2, rating: 5 };
      crystals.sync([changed], true);
      expect(scene.meshes).toHaveLength(5);
      expect(scene.getMeshByName("memory-crystal:you:0")!.position.equals(crystalSlots(changed)[0]!.position)).toBe(true);
      crystals.sync([{ ...changed, seatId: "opponent", seat: "opponent" }], true);
      expect(scene.getMeshByName("memory-crystal:you:0")).toBeNull();
      expect(scene.meshes).toHaveLength(5);
      crystals.dispose();
      expect(scene.meshes).toHaveLength(0);
    } finally { scene.dispose(); engine.dispose(); }
  });
});
