import { Color3, Mesh, MeshBuilder, StandardMaterial, TransformNode, Vector3, VertexData, type Scene } from "@babylonjs/core";
import { EXTERNAL_MARKER_ROW } from "./poses";

/** Static station marker: ribbed docking spine, blue/silver habitat and tapered fin banks.
 * Exterior reference: https://www.meshweaver.com/atmosphere-vfx--babylon-5-lost-tales.html
 */
export function buildBabylonStation(scene: Scene) {
  const root = new TransformNode("babylon-5-station", scene);
  root.position.set(-2.65, EXTERNAL_MARKER_ROW.y, EXTERNAL_MARKER_ROW.z);
  root.rotation.y = Math.PI;

  const material = (name: string, color: Color3, glow = 0.12) => {
    const result = new StandardMaterial(`station-${name}`, scene);
    result.diffuseColor = color;
    result.emissiveColor = color.scale(glow);
    result.specularColor = new Color3(0.16, 0.19, 0.23);
    return result;
  };
  const blue = material("blue-hull", new Color3(0.25, 0.32, 0.63));
  const silver = material("silver-panels", new Color3(0.62, 0.65, 0.68));
  const metal = material("structure", new Color3(0.40, 0.39, 0.36));
  const dark = material("docking", new Color3(0.10, 0.13, 0.18));
  const solar = material("solar-panels", new Color3(0.12, 0.25, 0.48));
  const red = material("gantry-stripes", new Color3(0.57, 0.13, 0.12));
  const window = material("windows", new Color3(0.56, 0.75, 0.86), 0.6);
  const parts: Mesh[] = [];
  const finish = (mesh: Mesh, mat: StandardMaterial) => {
    mesh.parent = root;
    mesh.material = mat;
    mesh.isPickable = false;
    parts.push(mesh);
    return mesh;
  };

  const cylinder = (name: string, x: number, length: number, diameter: number, mat: StandardMaterial, endDiameter = diameter) => {
    const mesh = finish(MeshBuilder.CreateCylinder(`station-${name}`, {
      height: length, diameterTop: diameter, diameterBottom: endDiameter, tessellation: 32,
    }, scene), mat);
    mesh.rotation.z = Math.PI / 2;
    mesh.position.x = x;
    return mesh;
  };
  const box = (name: string, x: number, y: number, z: number, width: number, height: number, depth: number, mat: StandardMaterial) => {
    const mesh = finish(MeshBuilder.CreateBox(`station-${name}`, { width, height, depth }, scene), mat);
    mesh.position.set(x, y, z);
    return mesh;
  };
  const rib = (name: string, x: number, diameter: number, thickness: number, mat: StandardMaterial) => {
    const mesh = finish(MeshBuilder.CreateTorus(`station-${name}`, { diameter, thickness, tessellation: 32 }, scene), mat);
    mesh.rotation.z = Math.PI / 2;
    mesh.position.x = x;
  };

  // Broad blue sector bands interrupt the silver habitat plating.
  const anchor = cylinder("habitat", 0.13, 1.65, 0.50, silver);
  for (const [index, x] of [-0.58, -0.07, 0.50, 0.87].entries()) {
    cylinder(`blue-sector-${index}`, x, index === 3 ? 0.22 : 0.15, 0.515, blue);
    rib(`sector-seam-${index}`, x - 0.085, 0.52, 0.012, metal);
  }
  // Long axial docking structure with exposed rails and a separate end hub.
  cylinder("aft-shoulder", -0.79, 0.24, 0.25, metal, 0.48);
  cylinder("docking-spine", -1.24, 0.68, 0.14, dark);
  for (let index = 0; index < 8; index += 1) {
    const angle = index * Math.PI / 4;
    box(`spine-rail-${index}`, -1.24, Math.cos(angle) * 0.087, Math.sin(angle) * 0.087,
      0.68, 0.025, 0.025, metal);
  }
  cylinder("docking-hub", -1.63, 0.13, 0.31, silver);
  rib("docking-rim", -1.71, 0.25, 0.04, metal);
  cylinder("docking-mouth", -1.715, 0.015, 0.19, dark);
  // Forward collar, narrow neck, then a spherical service bulb with a short flat face.
  cylinder("forward-collar", 1.00, 0.16, 0.56, silver);
  cylinder("forward-blue", 1.10, 0.10, 0.48, blue);
  cylinder("forward-neck", 1.22, 0.16, 0.34, dark);
  const bulbProfile = Array.from({ length: 25 }, (_, index) => {
    const axial = -0.22 + index / 24 * 0.43;
    return new Vector3(Math.sqrt(0.27 * 0.27 - axial * axial), axial, 0);
  });
  const bulb = finish(MeshBuilder.CreateLathe("station-forward-bulb", {
    shape: bulbProfile, tessellation: 40, cap: Mesh.CAP_ALL,
  }, scene), blue);
  bulb.rotation.z = -Math.PI / 2;
  bulb.position.x = 1.39;
  cylinder("forward-face-rim", 1.605, 0.025, 0.34, silver);
  cylinder("forward-face", 1.621, 0.009, 0.27, metal);

  for (let index = 0; index < 8; index += 1) {
    const angle = index * Math.PI / 4;
    const y = Math.cos(angle) * 0.258;
    const z = Math.sin(angle) * 0.258;
    box(`hull-rail-${index}`, 0.12, y, z, 1.50, 0.013, 0.013, metal);
    box(`window-strip-${index}`, 0.22, y * 1.012, z * 1.012, 0.31, 0.008, 0.008, window);
  }

  // Three successive fin banks: closed tapered prisms, with inset blue panels.
  const fin = (name: string, x: number, angle: number, inset: number, mat: StandardMaterial) => {
    const outline = [
      [x - 0.09 + inset, 0.24 + inset], [x + 0.09 - inset, 0.24 + inset],
      [x + 0.035 - inset, 0.76 - inset], [x - 0.035 + inset, 0.76 - inset],
    ] as const;
    const positions: number[] = [];
    const thickness = inset === 0 ? 0.018 : 0.022;
    for (const side of [-1, 1]) for (const [axial, radial] of outline) {
      positions.push(axial, Math.cos(angle) * radial - Math.sin(angle) * thickness * side,
        Math.sin(angle) * radial + Math.cos(angle) * thickness * side);
    }
    const indices = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7,
      0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
    // Babylon's left-handed builder geometry uses this outward winding.
    for (let index = 0; index < indices.length; index += 3) {
      [indices[index + 1], indices[index + 2]] = [indices[index + 2]!, indices[index + 1]!];
    }
    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);
    const data = new VertexData();
    data.positions = positions;
    data.indices = indices;
    data.normals = normals;
    data.uvs = new Array(16).fill(0);
    data.applyToMesh(finish(new Mesh(`station-${name}`, scene), mat));
  };
  for (let bank = 0; bank < 3; bank += 1) {
    for (let arm = 0; arm < 4; arm += 1) {
      const angle = Math.PI / 4 + arm * Math.PI / 2;
      const x = -0.62 + bank * 0.24;
      fin(`fin-frame-${bank}-${arm}`, x, angle, 0, silver);
      fin(`fin-panel-${bank}-${arm}`, x, angle, 0.012, solar);
    }
  }
  // Raised gantry, including the striped service modules visible above the hull.
  box("gantry", 0.46, 0.34, 0, 2.30, 0.055, 0.11, metal);
  for (const x of [-0.64, 0.88, 1.49]) box(`gantry-support-${x}`, x, 0.29, 0, 0.055, 0.16, 0.11, silver);
  // The overhead structure forks into two slender prongs beyond the rounded nose.
  box("gantry-fork", 1.44, 0.34, 0, 0.22, 0.055, 0.23, metal);
  for (const z of [-0.10, 0.10]) {
    box(`forward-prong-${z}`, 1.70, 0.34, z, 0.52, 0.035, 0.035, silver);
    const tip = cylinder(`forward-prong-tip-${z}`, 2.00, 0.08, 0.035, silver, 0.012);
    tip.position.y = 0.34;
    tip.position.z = z;
  }
  for (let index = 0; index < 8; index += 1) {
    box(`gantry-striped-unit-${index}`, -0.35 + index * 0.10, 0.40, 0, 0.082, 0.09, 0.13, index % 2 ? silver : red);
  }

  // Batch static detail by material, retaining the habitat as the label anchor.
  for (const mat of [blue, silver, metal, dark, solar, red, window]) {
    const group = parts.filter(mesh => mesh !== anchor && mesh.material === mat);
    if (!group.length) continue;
    for (const mesh of group) { mesh.parent = null; mesh.computeWorldMatrix(true); }
    const merged = Mesh.MergeMeshes(group, true, true);
    if (merged) {
      merged.name = `station-detail-${mat.name}`;
      merged.parent = root;
      merged.isPickable = false;
    }
  }
  return { root, anchor };
}
