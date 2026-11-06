import { describe, expect, it } from "vitest";
import { ArcRotateCamera, Matrix, NullEngine, Scene, Vector3, Viewport } from "@babylonjs/core";
import { InfluenceCrystals, crystalColumnSlot, crystalLabel, crystalSlots, powerCalculationText, type CrystalInfluence } from "./influence-crystals";
import { frameCamera, projectNdc } from "./poses";

const value: CrystalInfluence = { seatId: "you", name: "You", seat: "player", rating: 10, available: 10, applied: 0, temporary: 0 };

describe("board influence memory crystals", () => {
  it("shows authoritative power and signed reasons, with an honest fallback for old snapshots", () => {
    const current = {...value,power:9,powerBreakdown:[{label:"Influence rating",amount:10},{label:"Payoff: previous action",amount:-1}]};
    expect(crystalLabel(current)).toContain("Power: 9");
    expect(powerCalculationText(current)).toContain("-1  Payoff: previous action");
    expect(powerCalculationText(current)).toContain("Total: 9");
    expect(powerCalculationText({...value,power:9})).toContain("unavailable in this snapshot");
  });
  it("renders the opponent crystals and label above the board divider", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    try {
      for (const preset of ["low", "medium", "high"] as const) {
        const frame = frameCamera(preset, 1280 / 720, 292 / 1280);
        const camera = new ArcRotateCamera("test", frame.alpha, frame.beta, frame.radius,
          new Vector3(frame.target.x, frame.target.y, frame.target.z), scene);
        camera.fov = 0.8;
        const transform = camera.getViewMatrix().multiply(camera.getProjectionMatrix());
        const project = (point: Vector3) => Vector3.Project(point, Matrix.Identity(), transform, new Viewport(0, 0, 1280, 720));
        const slot = crystalColumnSlot("opponent", frame, 1280, 720);
        const root = new Vector3(slot.position.x, slot.position.y, slot.position.z);
        // Include the lower edge of the billboard, not just its centre.
        const label = root.add(new Vector3(0, 0.1, 1.08).scale(slot.scale))
          .subtract(new Vector3(0, Math.cos(frame.elevationDeg * Math.PI / 180), -Math.sin(frame.elevationDeg * Math.PI / 180)).scale(0.475 * slot.scale));
        expect(root.z).toBeLessThan(-4);
        expect(project(root).y).toBeLessThan(project(Vector3.Zero()).y);
        expect(project(label).y).toBeLessThan(project(Vector3.Zero()).y);
        camera.dispose();
      }
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("keeps both grids in the left board column across camera angles and sizes", () => {
    for (const [width, height] of [[1280, 720], [1920, 1080], [1024, 768], [720, 960]]) {
      for (const preset of ["low", "medium", "high"] as const) {
        const camera = frameCamera(preset, width! / height!);
        const points = (["player", "opponent"] as const).map(seat => {
          const slot = crystalColumnSlot(seat, camera, width!, height!);
          const point = projectNdc(slot.position, camera);
          const pixelX = (point.x + 1) * width! / 2;
          expect(pixelX).toBeGreaterThan(308);
          expect(pixelX).toBeLessThan(400);
          return point;
        });
        expect(points[0]!.x).toBeCloseTo(points[1]!.x);
        expect(points[0]!.y).toBeLessThan(points[1]!.y);
        expect(points[1]!.y).toBeGreaterThan(projectNdc({ x: 0, y: 0, z: 0 }, camera).y);
      }
    }
  });
  it("represents every available and spent point, with separate temporary crystals and available/total numbers", () => {
    const current = { ...value, available: 7, applied: 3, temporary: 2 };
    const slots = crystalSlots(current);
    expect(slots.filter(slot => slot.spent)).toHaveLength(3);
    expect(slots.filter(slot => !slot.spent && !slot.temporary)).toHaveLength(7);
    expect(slots.filter(slot => slot.temporary)).toHaveLength(2);
    expect(crystalLabel(current)).toContain("7/10  +2 temp");
    expect(crystalSlots({ ...current, seat: "opponent" })[0]!.position.x).toBe(slots[0]!.position.x);
  });

  it("keeps every crystal in place when spent and readied, including duplicate updates", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const crystals = new InfluenceCrystals(scene, "reduced", false);
    try {
      crystals.sync([value], false);
      const positions = scene.meshes.map(mesh => mesh.position.clone());
      const token = scene.getMeshByName("memory-crystal:you:0")!;
      const initial = token.position.clone();
      const spent = { ...value, available: 7, applied: 3 };
      crystals.sync([spent], false);
      expect(token.position.equals(initial)).toBe(true);
      expect(token.material!.name).toBe("memory-crystal-spent");
      crystals.update(250, false);
      expect(token.position.equals(initial)).toBe(true);
      crystals.sync([spent], false);
      crystals.update(250, false);
      expect(token.position.subtract(crystalSlots(spent)[0]!.position).length()).toBeLessThan(0.00001);
      crystals.sync([value], false);
      crystals.update(500, false);
      expect(scene.getMeshByName("memory-crystal:you:0")).toBe(token);
      expect(token.position.subtract(initial).length()).toBeLessThan(0.00001);
      expect(token.material!.name).toBe("memory-crystal-lit");
      expect(scene.meshes).toHaveLength(10);
      expect(scene.meshes.every((mesh, index) => mesh.position.equals(positions[index]!))).toBe(true);
    } finally { crystals.dispose(); scene.dispose(); engine.dispose(); }
  });

  it("lays out five crystals per row on one level, including temporary influence and large ratings", () => {
    const slots = crystalSlots({ ...value, available: 19, applied: 8, temporary: 2 });
    expect(slots).toHaveLength(29);
    expect(new Set(slots.map(slot => slot.position.y)).size).toBe(1);
    const rows = new Map<number, typeof slots>();
    for (const slot of slots) {
      const row = rows.get(slot.position.z) ?? [];
      row.push(slot);
      rows.set(slot.position.z, row);
    }
    expect([...rows.values()].map(row => row.length)).toEqual([5, 5, 5, 5, 5, 4]);
    expect(new Set(slots.map(slot => slot.position.asArray().join(","))).size).toBe(29);
    expect(slots.slice(27).every(slot => slot.temporary)).toBe(true);
    const readied = crystalSlots({ ...value, available: 27, applied: 0, temporary: 2 });
    expect(slots.every((slot, index) => slot.position.equals(readied[index]!.position))).toBe(true);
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
