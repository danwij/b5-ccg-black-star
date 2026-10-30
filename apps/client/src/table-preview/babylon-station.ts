import { Color3, Mesh, MeshBuilder, StandardMaterial, TransformNode, Vector3, VertexData, type Material, type Scene } from "@babylonjs/core";
import { EXTERNAL_MARKER_ROW } from "./poses";
import { createStationHullMaterial, createStationRadiatorMaterial } from "./station-materials";

/** Foundation Imaging animator Mojo, 5 February 1994: one turn per minute.
 * https://groups.google.com/g/alt.tv.babylon-5/c/1xoQ4e-yxPY/m/jawvJmEmYvUJ
 */
export const STATION_ROTATION_PERIOD_MS = 60_000;

/** Station marker: fixed spine and fin banks surrounding a rotating habitat.
 * Exterior reference: https://www.meshweaver.com/atmosphere-vfx--babylon-5-lost-tales.html
 */
export function buildBabylonStation(scene: Scene) {
  const root = new TransformNode("babylon-5-station", scene);
  root.position.set(-2.65, EXTERNAL_MARKER_ROW.y, EXTERNAL_MARKER_ROW.z);
  root.rotation.y = Math.PI;
  const carousel = new TransformNode("station-carousel", scene);
  carousel.parent = root;
  let section = root;

  const material = (name: string, color: Color3, glow = 0.12) => {
    const result = new StandardMaterial(`station-${name}`, scene);
    result.diffuseColor = color;
    result.emissiveColor = color.scale(glow);
    result.specularColor = new Color3(0.16, 0.19, 0.23);
    return result;
  };
  const silver = material("silver-panels", new Color3(0.43, 0.46, 0.48));
  const metal = material("structure", new Color3(0.29, 0.31, 0.33));
  const dark = material("docking", new Color3(0.10, 0.13, 0.18));
  const radiator = createStationRadiatorMaterial(scene);
  const hull = createStationHullMaterial(scene);
  const red = material("gantry-stripes", new Color3(0.36, 0.055, 0.06));
  const parts: Mesh[] = [];
  const finish = (mesh: Mesh, mat: Material) => {
    mesh.parent = section;
    mesh.material = mat;
    mesh.isPickable = false;
    parts.push(mesh);
    return mesh;
  };

  const cylinder = (name: string, x: number, length: number, diameter: number, mat: Material, endDiameter = diameter) => {
    const mesh = finish(MeshBuilder.CreateCylinder(`station-${name}`, {
      height: length, diameterTop: diameter, diameterBottom: endDiameter, tessellation: 32,
    }, scene), mat);
    mesh.rotation.z = Math.PI / 2;
    mesh.position.x = x;
    return mesh;
  };
  const box = (name: string, x: number, y: number, z: number, width: number, height: number, depth: number, mat: Material) => {
    const mesh = finish(MeshBuilder.CreateBox(`station-${name}`, { width, height, depth }, scene), mat);
    mesh.position.set(x, y, z);
    return mesh;
  };
  const rib = (name: string, x: number, diameter: number, thickness: number, mat: Material) => {
    const mesh = finish(MeshBuilder.CreateTorus(`station-${name}`, { diameter, thickness, tessellation: 32 }, scene), mat);
    mesh.rotation.z = Math.PI / 2;
    mesh.position.x = x;
  };
  const shell = (name: string, profile: readonly (readonly [number, number])[], mat: Material) => {
    const mesh = finish(MeshBuilder.CreateLathe(`station-${name}`, {
      shape: profile.map(([x, radius]) => new Vector3(radius, x, 0)), tessellation: 48, cap: Mesh.CAP_ALL,
    }, scene), mat);
    mesh.rotation.z = -Math.PI / 2;
    return mesh;
  };

  // The habitat widens into the broad forward shoulder seen in the supplied reference.
  section = carousel;
  shell("habitat", [[-0.86,0.29],[-0.75,0.30],[-0.62,0.31],[-0.35,0.34],
    [-0.18,0.35],[0.26,0.35],[0.36,0.37],[0.44,0.42],[0.72,0.42],[0.84,0.39]], hull);
  for (const [x, diameter] of [[-0.66,0.62],[-0.20,0.70],[0.40,0.81],[0.77,0.82]]) {
    rib(`sector-joint-${x}`, x!, diameter!, 0.012, metal);
  }
  // The fixed aft cone meets the habitat at the same radius. A narrow bearing
  // seam preserves the rotating joint without an oversized, overlapping drum.
  section = root;
  shell("reactor-housing", [[-1.12,0.075],[-1.06,0.10],[-0.98,0.17],
    [-0.91,0.24],[-0.86,0.29],[-0.83,0.293]], hull);
  rib("rear-bearing-seam", -0.845, 0.586, 0.008, metal);
  rib("rear-shaft-collar", -1.08, 0.17, 0.012, metal);
  cylinder("docking-spine", -1.35, 0.60, 0.14, metal);
  for (let index = 0; index < 8; index += 1) {
    const angle = index * Math.PI / 4;
    box(`spine-rail-${index}`, -1.35, Math.cos(angle) * 0.077, Math.sin(angle) * 0.077,
      0.60, 0.014, 0.014, silver);
    const path = [new Vector3(-1.16, Math.cos(angle)*0.077, Math.sin(angle)*0.077),
      new Vector3(-1.02, Math.cos(angle)*0.15, Math.sin(angle)*0.15),
      new Vector3(-0.86, Math.cos(angle)*0.295, Math.sin(angle)*0.295)];
    finish(MeshBuilder.CreateTube(`station-reactor-brace-${index}`, {
      path, radius: 0.009, tessellation: 6, cap: Mesh.CAP_ALL,
    }, scene), metal);
  }
  cylinder("reactor-end-hub", -1.63, 0.13, 0.30, metal);
  rib("reactor-end-rim", -1.71, 0.27, 0.018, silver);
  cylinder("reactor-end-face", -1.715, 0.015, 0.24, metal);
  cylinder("reactor-end-cap", -1.73, 0.025, 0.09, silver);
  for (let index = 0; index < 6; index += 1) {
    const angle = index*Math.PI/3;
    const spoke = box(`reactor-end-groove-${index}`, -1.732, Math.cos(angle)*0.085,
      Math.sin(angle)*0.085, 0.018, 0.06, 0.010, dark);
    spoke.rotation.x = angle;
  }
  // Rounded cowl, exposed service cage and a separate spherical docking head.
  section = carousel;
  shell("forward-cowl", [[0.78,0.39],[0.87,0.38],[0.96,0.34],[1.05,0.28],[1.10,0.22]], hull);
  cylinder("forward-neck-core", 1.28, 0.38, 0.19, dark);
  for (let index = 0; index < 8; index += 1) {
    const angle = index * Math.PI / 4;
    const path = [new Vector3(1.03, Math.cos(angle)*0.25, Math.sin(angle)*0.25),
      new Vector3(1.20, Math.cos(angle)*0.20, Math.sin(angle)*0.20),
      new Vector3(1.48, Math.cos(angle)*0.24, Math.sin(angle)*0.24)];
    finish(MeshBuilder.CreateTube(`station-neck-brace-${index}`, { path, radius: 0.024, tessellation: 6, cap: Mesh.CAP_ALL }, scene), metal);
    box(`neck-red-slot-${index}`, 1.29, Math.cos(angle)*0.22, Math.sin(angle)*0.22, 0.14, 0.022, 0.022, red);
  }
  rib("neck-aft-ring", 1.12, 0.40, 0.025, metal);
  rib("neck-forward-ring", 1.46, 0.46, 0.025, metal);
  const bulbProfile = Array.from({ length: 25 }, (_, index) => {
    const axial = -0.23 + index / 24 * 0.45;
    return new Vector3(Math.sqrt(0.31 * 0.31 - axial * axial), axial, 0);
  });
  const bulb = finish(MeshBuilder.CreateLathe("station-forward-bulb", {
    shape: bulbProfile, tessellation: 40, cap: Mesh.CAP_ALL,
  }, scene), hull);
  bulb.rotation.z = -Math.PI / 2;
  bulb.position.x = 1.65;
  cylinder("forward-face-rim", 1.885, 0.035, 0.43, metal);
  rib("forward-docking-rim", 1.91, 0.37, 0.025, silver);
  cylinder("forward-face", 1.918, 0.01, 0.33, dark);
  for (let index = 0; index < 12; index += 1) {
    const angle = index*Math.PI/6;
    box(`docking-segment-${index}`, 1.925, Math.cos(angle)*0.16, Math.sin(angle)*0.16, 0.02, 0.018, 0.018, silver);
  }

  // Three fixed radiator fin banks: closed tapered prisms, with inset blue panels.
  section = root;
  const prism = (name: string, positions: number[], mat: Material, uvs = new Array(16).fill(0)) => {
    const indices = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7,
      0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
    for (let index = 0; index < indices.length; index += 3) {
      [indices[index + 1], indices[index + 2]] = [indices[index + 2]!, indices[index + 1]!];
    }
    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);
    const data = new VertexData();
    data.positions = positions;
    data.indices = indices;
    data.normals = normals;
    data.uvs = uvs;
    const mesh = finish(new Mesh(`station-${name}`, scene), mat);
    data.applyToMesh(mesh);
    return mesh;
  };
  const wedge = (name: string, outline: readonly (readonly [number, number])[], z: number, depth: number, mat: Material) => {
    const positions: number[] = [];
    for (const side of [-1, 1]) for (const [x, y] of outline) positions.push(x, y, z + side*depth/2);
    prism(name, positions, mat).convertToFlatShadedMesh();
  };
  // Both side banks stand vertically, rather than forming radial X-shaped wings.
  const fin = (name: string, x: number, direction: number, bankZ: number, inset: number, mat: Material) => {
    const outline = [
      [x - 0.060 + inset, 0.20 + inset], [x + 0.060 - inset, 0.20 + inset],
      [x + 0.035 - inset, 0.92 - inset], [x - 0.035 + inset, 0.92 - inset],
    ] as const;
    const positions: number[] = [];
    const thickness = inset === 0 ? 0.018 : 0.022;
    for (const side of [-1, 1]) for (const [axial, radial] of outline) {
      positions.push(axial, direction * radial, bankZ + direction * thickness * side);
    }
    prism(name, positions, mat, [0,0, 1,0, 1,1, 0,1, 0,0, 1,0, 1,1, 0,1]);
  };
  // Fixed side rails flank the aft rotating habitat with clearance from its
  // skin. Their aft cross-member anchors to the stationary bearing housing.
  box("radiator-bearing-cross-member", -0.86, 0, 0, 0.055, 0.07, 0.77, metal);
  for (const bankZ of [-0.36, 0.36]) {
    box(`radiator-side-rail-${bankZ}`, -0.64, 0, bankZ, 0.65, 0.07, 0.07, metal);
    for (let bank = 0; bank < 3; bank += 1) {
      const x = -0.86 + bank * 0.22;
      for (const direction of [-1, 1]) {
        box(`fin-mount-${bankZ}-${bank}-${direction}`, x, direction*0.12, bankZ, 0.04, 0.24, 0.045, silver);
        fin(`fin-frame-${bankZ}-${bank}-${direction}`, x, direction, bankZ, 0, silver);
        fin(`fin-panel-${bankZ}-${bank}-${direction}`, x, direction, bankZ, 0.009, radiator);
      }
    }
  }
  // The dorsal structure stays solid over the hull and service cage; only its
  // forward end splits into the two short points above the docking head.
  wedge("gantry-aft", [[-0.85,0.40],[0.83,0.43],[0.98,0.47],[-0.48,0.47]], 0, 0.18, metal);
  wedge("container-aft-frame", [[-0.85,0.43],[-0.55,0.47],[-0.55,0.60],[-0.73,0.60]], 0, 0.24, metal);
  wedge("container-forward-frame", [[0.42,0.47],[0.98,0.47],[0.74,0.60],[0.42,0.60]], 0, 0.24, metal);
  for (const x of [-0.62, 0.78]) box(`gantry-support-${x}`, x, 0.43, 0, 0.07, 0.16, 0.16, silver);
  wedge("gantry-forward", [[0.83,0.47],[1.42,0.40],[1.46,0.46],[0.98,0.59]], 0, 0.32, metal);
  // A broad, flat arrowhead forks around an open-ended rectangular slot.
  // Taper in plan as well as elevation, rather than using two thin side bars.
  const forkHeight = (x: number) => 0.46 - (x - 1.40) * 0.22;
  const forkPlate = (name: string, outline: readonly (readonly [number, number])[]) => {
    const positions: number[] = [];
    for (const side of [-1, 1]) for (const [x, z] of outline) {
      positions.push(x, forkHeight(x) + side * 0.025, -z);
    }
    prism(name, positions, metal).convertToFlatShadedMesh();
  };
  forkPlate("fork-shoulder", [[1.36,-0.16],[1.68,-0.27],[1.68,0.27],[1.36,0.16]]);
  for (const side of [-1, 1]) {
    const outline: [number, number][] = [[1.65,0.065],[2.16,0.065],[2.12,0.105],[1.65,0.27]];
    const mirrored = outline.map(([x, z]) => [x, z * side] as const);
    forkPlate(`forward-prong-${side}`, side < 0 ? mirrored.reverse() : mirrored);
    finish(MeshBuilder.CreateTube(`station-fork-inner-edge-${side}`, {
      path: [new Vector3(1.69, forkHeight(1.69)+0.026, side*0.065),
        new Vector3(2.14, forkHeight(2.14)+0.026, side*0.065)],
      radius: 0.005, tessellation: 4, cap: Mesh.CAP_ALL,
    }, scene), silver);
  }
  // Red cargo modules sit inside a continuous frame, below its top edge.
  for (const z of [-0.12, 0.12]) {
    box(`container-lower-rail-${z}`, -0.065, 0.472, z, 0.99, 0.018, 0.016, metal);
    box(`container-upper-rail-${z}`, -0.065, 0.594, z, 0.99, 0.012, 0.016, metal);
  }
  for (let index = 0; index < 6; index += 1) {
    const x = -0.48 + index * 0.16;
    wedge(`gantry-container-${index}`, [[x-0.070,0.48],[x+0.065,0.48],[x+0.065,0.586],[x-0.048,0.586]],
      0, 0.22, red);
    for (const z of [-0.12, 0.12]) {
      box(`gantry-unit-edge-${index}-${z}`, x-0.075, 0.534, z, 0.010, 0.12, 0.014, silver);
    }
  }

  // Batch by both material and section, keeping moving and fixed parts separate.
  for (const parent of [root, carousel]) for (const mat of [hull, silver, metal, dark, radiator, red]) {
    const group = parts.filter(mesh => mesh.parent === parent && mesh.material === mat);
    if (!group.length) continue;
    for (const mesh of group) { mesh.parent = null; mesh.computeWorldMatrix(true); }
    const merged = Mesh.MergeMeshes(group, true, true);
    if (merged) {
      merged.name = `${parent === carousel ? "carousel" : "station"}-detail-${mat.name}`;
      merged.parent = parent;
      merged.isPickable = false;
    }
  }
  // A fixed anchor keeps the number upright, slightly forward on the habitat hull.
  const anchor = MeshBuilder.CreateBox("station-influence-anchor", { width: 1.65, height: 0.5, depth: 0.5 }, scene);
  anchor.parent = root;
  anchor.position.x = 0.38;
  anchor.isVisible = false;
  anchor.isPickable = false;
  let elapsedMs = 0;
  const update = (deltaMs: number, reducedMotion: boolean): void => {
    if (reducedMotion || !Number.isFinite(deltaMs) || deltaMs <= 0) return;
    // Ignore long background-tab gaps rather than fast-forwarding on return.
    elapsedMs = (elapsedMs + Math.min(deltaMs, 250)) % STATION_ROTATION_PERIOD_MS;
    carousel.rotation.x = elapsedMs * Math.PI * 2 / STATION_ROTATION_PERIOD_MS;
  };
  return { root, anchor, carousel, update };
}
