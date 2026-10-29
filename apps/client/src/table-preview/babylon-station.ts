import { Color3, MeshBuilder, StandardMaterial, TransformNode, type Scene } from "@babylonjs/core";

/** Static, stylized station marker in the neutral gap between the playing fields. */
export function buildBabylonStation(scene: Scene) {
  const root = new TransformNode("babylon-5-station", scene);
  root.position.set(0, 0.65, 0);

  const material = (name: string, color: Color3, glow = 0.12) => {
    const result = new StandardMaterial(`station-${name}`, scene);
    result.diffuseColor = color;
    result.emissiveColor = color.scale(glow);
    result.specularColor = new Color3(0.16, 0.19, 0.23);
    return result;
  };
  const blue = material("blue-hull", new Color3(0.16, 0.32, 0.55));
  const metal = material("structure", new Color3(0.48, 0.36, 0.27));
  const dark = material("docking", new Color3(0.12, 0.16, 0.21));
  const window = material("windows", new Color3(0.4, 0.7, 0.83), 0.65);

  const cylinder = (name: string, x: number, length: number, diameter: number, mat: StandardMaterial) => {
    const mesh = MeshBuilder.CreateCylinder(`station-${name}`, { height: length, diameter, tessellation: 24 }, scene);
    mesh.parent = root;
    mesh.rotation.z = Math.PI / 2;
    mesh.position.x = x;
    mesh.material = mat;
    mesh.isPickable = false;
    return mesh;
  };

  const anchor = cylinder("habitat", 0, 1.65, 0.48, blue);
  cylinder("aft-hull", -1.03, 0.42, 0.33, metal);
  cylinder("reactor", -1.30, 0.18, 0.24, dark);
  cylinder("forward-hub", 0.93, 0.3, 0.57, metal);
  cylinder("docking-port", 1.14, 0.16, 0.25, dark);

  for (let index = 0; index < 9; index += 1) {
    const ring = MeshBuilder.CreateTorus(`station-hull-band-${index}`, {
      diameter: 0.49, thickness: 0.018, tessellation: 24,
    }, scene);
    ring.parent = root;
    ring.rotation.z = Math.PI / 2;
    ring.position.x = -0.72 + index * 0.18;
    ring.material = index % 3 === 0 ? window : metal;
    ring.isPickable = false;
  }

  // Four forward stabilizers give the long blue habitat its recognizable silhouette.
  for (let index = 0; index < 4; index += 1) {
    const angle = Math.PI / 4 + index * Math.PI / 2;
    const fin = MeshBuilder.CreateBox(`station-stabilizer-${index}`, {
      width: 0.75, height: 0.055, depth: 0.46,
    }, scene);
    fin.parent = root;
    fin.position.set(0.85, Math.sin(angle) * 0.36, Math.cos(angle) * 0.36);
    fin.rotation.x = -angle;
    fin.material = metal;
    fin.isPickable = false;
  }
  return { root, anchor };
}
