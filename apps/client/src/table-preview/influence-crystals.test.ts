import { describe, expect, it } from "vitest";
import { ArcRotateCamera, InstancedMesh, Mesh, MeshBuilder, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { InfluenceCrystals, crystalColumnSlot, crystalLabel, crystalSlots, powerCalculationText, type CrystalInfluence } from "./influence-crystals";
import { frameCamera, projectNdc } from "./poses";

const value: CrystalInfluence = { seatId: "you", name: "You", seat: "player", rating: 10, available: 10, applied: 0, temporary: 0 };

describe("board influence memory crystals", () => {
  it("shares the exact crystal geometry across bounded material sources and cleans up every instance", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const crystals = new InfluenceCrystals(scene, "full", false);
    try {
      crystals.sync([{...value,available:7,applied:3,temporary:2}],false);
      const tokens = [...Reflect.get(crystals,"tokens").values()] as Array<{mesh:InstancedMesh}>;
      expect(tokens).toHaveLength(12);
      expect(tokens.every(t=>t.mesh instanceof InstancedMesh&&!t.mesh.isPickable)).toBe(true);
      expect(scene.geometries).toHaveLength(1);
      expect(new Set(tokens.map(t=>t.mesh.sourceMesh.geometry)).size).toBe(1);
      expect(Reflect.get(crystals,"sources").size).toBe(3);
      expect([...Reflect.get(crystals,"sources").values()].every((m:Mesh)=>!m.isVisible&&!m.isPickable)).toBe(true);
      for(let i=0;i<8;i++)crystals.sync([{...value,available:i%2?6:7,applied:i%2?4:3,temporary:2}],false);
      expect(Reflect.get(crystals,"sources").size).toBe(3);
      crystals.dispose();expect(scene.meshes).toHaveLength(0);expect(scene.geometries).toHaveLength(0);
    } finally {scene.dispose();engine.dispose();}
  });

  it("preserves in-flight movement while other crystals change material", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const crystals = new InfluenceCrystals(scene,"full",false);
    try {
      const start={...value,temporary:2};crystals.sync([start],false);
      crystals.sync([{...start,available:12,rating:12}],false);crystals.update(125,false);
      const token=Reflect.get(crystals,"tokens").get("you:temporary:0"),position=token.mesh.position.clone();
      const from=token.from.clone(),target=token.target.clone(),elapsed=token.elapsed;
      crystals.sync([{...start,available:9,applied:3,rating:12}],false);
      expect(token.mesh.position.equals(position)).toBe(true);expect(token.from.equals(from)).toBe(true);
      expect(token.target.equals(target)).toBe(true);expect(token.elapsed).toBe(elapsed);
      crystals.update(125,false);expect(token.elapsed).toBe(250);
    }finally{crystals.dispose();scene.dispose();engine.dispose();}
  });

  it("shows authoritative power and signed reasons, with an honest fallback for old snapshots", () => {
    const current = {...value,power:9,powerBreakdown:[{label:"Influence rating",amount:10},{label:"Payoff: previous action",amount:-1}]};
    expect(crystalLabel(current)).toContain("Power: 9");
    expect(powerCalculationText(current)).toContain("-1  Payoff: previous action");
    expect(powerCalculationText(current)).toContain("Total: 9");
    expect(powerCalculationText({...value,power:9})).toContain("unavailable in this snapshot");
  });
  it("fits readable labels below each grid without crossing the divider at different camera angles and sizes", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const crystals = new InfluenceCrystals(scene, "reduced", false);
    try {
      crystals.sync([value,{...value,seatId:"other",seat:"opponent"}],true);
      for (const id of ["you","other"]) {
        const mesh = MeshBuilder.CreatePlane(id,{width:2.1,height:2.1*300/440},scene);
        mesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
        Reflect.get(crystals,"labels").set(id,{mesh,texture:{dispose(){}},value:""});
      }
      for (const [width,height] of [[1280,720],[1920,1080],[720,960],[390,844],[1024,600]]) for (const preset of ["low", "medium", "high"] as const) {
        const frame = frameCamera(preset, width/height, Math.min(.36,292/width));
        const camera = new ArcRotateCamera("test", frame.alpha, frame.beta, frame.radius,
          new Vector3(frame.target.x, frame.target.y, frame.target.z), scene);
        scene.activeCamera = camera;
        camera.fov = 0.8;
        crystals.layout(frame,width,height);
        const dividerY = (1-projectNdc(Vector3.Zero(),frame).y)*height/2;
        for (const id of ["you","other"]) {
          const label = scene.getMeshByName(id)!;
          const p = projectNdc(label.position,frame);
          const labelHeight = label.scaling.y * (2.1*300/440) / (2*p.depth*frame.tanY)*height;
          const labelWidth = label.scaling.x * 2.1 / (2*p.depth*frame.tanX)*width;
          const centreY = (1-p.y)*height/2;
          const lowerEdgeY = label.position.y - label.scaling.y * (2.1*300/440/2) * Math.cos(frame.elevationDeg*Math.PI/180);
          expect(lowerEdgeY).toBeGreaterThan(0);
          expect(labelWidth*28/440*Math.max(1,220/labelWidth)).toBeGreaterThanOrEqual(13.999);
          expect((p.x+1)*width/2+labelWidth/2).toBeLessThan(width);
          if (id==="other") expect(centreY+labelHeight/2).toBeLessThanOrEqual(dividerY-11.9);
          else expect(centreY-labelHeight/2).toBeGreaterThan(dividerY);
          expect(centreY+labelHeight/2).toBeLessThan(height*.82);
        }
        camera.dispose();
      }
    } finally { crystals.dispose(); scene.dispose(); engine.dispose(); }
  });
  it("mirrors both grids to the right edge when the status panel takes the left, with yours higher to clear your piles", () => {
    const camera = frameCamera("medium", 1280 / 720);
    for (const seat of ["player", "opponent"] as const) {
      const left = projectNdc(crystalColumnSlot(seat, camera, 1280, 720, 0).position, camera);
      const right = projectNdc(crystalColumnSlot(seat, camera, 1280, 720, 0, true).position, camera);
      expect(right.x).toBeCloseTo(-left.x, 6);
      if (seat === "player") expect(right.y - left.y).toBeCloseTo(140 / 720, 6); else expect(right.y).toBeCloseTo(left.y, 6);
    }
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
          expect(pixelX).toBeLessThanOrEqual(448.001);
          const displayWidth = slot.scale * 2.1 / (2 * point.depth * camera.tanX) * width!;
          expect(displayWidth).toBeGreaterThanOrEqual(220 - 0.001);
          expect(displayWidth).toBeLessThanOrEqual(280 + 0.001);
          expect(displayWidth * 28 / 440).toBeGreaterThanOrEqual(14 - 0.001);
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
      const positions = new Map(scene.meshes.filter(mesh=>mesh.name.startsWith("memory-crystal:")).map(mesh=>[mesh.name,mesh.position.clone()]));
      const token = scene.getMeshByName("memory-crystal:you:0")!;
      const initial = token.position.clone();
      const spent = { ...value, available: 7, applied: 3 };
      crystals.sync([spent], false);
      expect(token.position.equals(initial)).toBe(true);
      expect(scene.getMeshByName("memory-crystal:you:0")!.material!.name).toBe("memory-crystal-spent");
      crystals.update(250, false);
      expect(token.position.equals(initial)).toBe(true);
      crystals.sync([spent], false);
      crystals.update(250, false);
      expect(token.position.subtract(crystalSlots(spent)[0]!.position).length()).toBeLessThan(0.00001);
      crystals.sync([value], false);
      crystals.update(500, false);
      const current = scene.getMeshByName("memory-crystal:you:0")!;
      expect(current.position.equals(initial)).toBe(true);
      expect(token.position.subtract(initial).length()).toBeLessThan(0.00001);
      expect(current.material!.name).toBe("memory-crystal-lit");
      const visible = scene.meshes.filter(mesh=>mesh.name.startsWith("memory-crystal:"));
      expect(visible).toHaveLength(10);
      expect(visible.every(mesh => mesh.position.equals(positions.get(mesh.name)!))).toBe(true);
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
      expect(scene.meshes.filter(mesh=>mesh.name.startsWith("memory-crystal:"))).toHaveLength(5);
      expect(scene.getMeshByName("memory-crystal:you:0")!.position.equals(crystalSlots(changed)[0]!.position)).toBe(true);
      crystals.sync([{ ...changed, seatId: "opponent", seat: "opponent" }], true);
      expect(scene.getMeshByName("memory-crystal:you:0")).toBeNull();
      expect(scene.meshes.filter(mesh=>mesh.name.startsWith("memory-crystal:"))).toHaveLength(5);
      crystals.dispose();
      expect(scene.meshes).toHaveLength(0);
    } finally { scene.dispose(); engine.dispose(); }
  });
});
