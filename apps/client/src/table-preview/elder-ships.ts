import { Color3, Curve3, Mesh, MeshBuilder, StandardMaterial, TransformNode, Vector3, type Scene } from "@babylonjs/core";
import { EXTERNAL_MARKER_ROW } from "./poses";

/** Neutral table markers based on the project's Vorlon Cruiser / Shadow Ship art. */
export function buildElderShipMarkers(scene: Scene) {
  const material = (name: string, color: Color3, glow = 0.15) => {
    const result = new StandardMaterial(name, scene);
    result.diffuseColor = color;
    result.emissiveColor = color.scale(glow);
    result.specularColor = new Color3(0.35, 0.38, 0.42);
    result.specularPower = 36;
    return result;
  };
  const gold = material("vorlon-gold", new Color3(0.62, 0.49, 0.20));
  const olive = material("vorlon-olive", new Color3(0.25, 0.32, 0.12));
  const teal = material("vorlon-veins", new Color3(0.17, 0.55, 0.48), 0.45);
  const black = material("shadow-carapace", new Color3(0.065, 0.055, 0.085), 0.3);
  const ridge = material("shadow-ridges", new Color3(0.16, 0.13, 0.21), 0.2);
  const parts: Mesh[] = [];
  const attach = (mesh: Mesh, root: TransformNode, mat: StandardMaterial) => {
    mesh.parent = root;
    mesh.material = mat;
    mesh.isPickable = false;
    parts.push(mesh);
    return mesh;
  };
  const pod = (name: string, root: TransformNode, mat: StandardMaterial, x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
    const mesh = attach(MeshBuilder.CreateSphere(name, { diameter: 1, segments: 20 }, scene), root, mat);
    mesh.position.set(x, y, z);
    mesh.scaling.set(sx, sy, sz);
    return mesh;
  };
  const tendril = (name: string, root: TransformNode, mat: StandardMaterial, points: Vector3[], radius: number) => {
    const path = Curve3.CreateCubicBezier(points[0]!, points[1]!, points[2]!, points[3]!, 20).getPoints();
    return attach(MeshBuilder.CreateTube(name, {
      path, tessellation: 10, cap: Mesh.CAP_ALL,
      radiusFunction: index => 0.003 + radius * Math.pow(1 - index / (path.length - 1), 1.25),
    }, scene), root, mat);
  };

  // Camera views +Z: positive world X is the viewer's left.
  const vorlonRoot = new TransformNode("vorlon-cruiser", scene);
  vorlonRoot.position.set(3.05, EXTERNAL_MARKER_ROW.y, EXTERNAL_MARKER_ROW.z);
  const vorlonAnchor = pod("vorlon-hull", vorlonRoot, gold, -0.15, 0, 0, 1.10, 0.34, 0.40);
  pod("vorlon-prow", vorlonRoot, gold, -0.61, -0.015, 0, 0.38, 0.25, 0.29);
  pod("vorlon-aft", vorlonRoot, olive, 0.36, -0.01, 0, 0.62, 0.25, 0.29);
  for (let index = 0; index < 4; index += 1) {
    const angle = Math.PI / 4 + index * Math.PI / 2;
    const radial = (x: number, r: number) => new Vector3(x, Math.cos(angle) * r, Math.sin(angle) * r);
    // Raised petal lobes arch out from the prow and narrow into long aft tendrils.
    const lobe = pod(`vorlon-petal-${index}`, vorlonRoot, olive,
      -0.1, Math.cos(angle) * 0.25, Math.sin(angle) * 0.25, 0.83, 0.14, 0.18);
    lobe.rotation.x = -angle;
    tendril(`vorlon-tendril-${index}`, vorlonRoot, gold,
      [radial(-0.53, 0.13), radial(-0.26, 0.58), radial(0.62, 0.40), radial(1.14, 0.52)], 0.065);
    tendril(`vorlon-vein-${index}`, vorlonRoot, teal,
      [radial(-0.46, 0.16), radial(-0.20, 0.43), radial(0.36, 0.36), radial(0.62, 0.32)], 0.012);
  }

  const shadowRoot = new TransformNode("shadow-ship", scene);
  shadowRoot.position.set(-3.15, EXTERNAL_MARKER_ROW.y, EXTERNAL_MARKER_ROW.z);
  const shadowAnchor = pod("shadow-hull", shadowRoot, black, 0, 0, 0, 0.83, 0.27, 0.64);
  pod("shadow-central-ridge", shadowRoot, ridge, -0.12, 0.1, 0, 0.55, 0.12, 0.18);
  for (const side of [-1, 1]) {
    for (let index = 0; index < 4; index += 1) {
      const baseX = -0.30 + index * 0.18;
      const tipX = -0.96 + index * 0.64;
      const reach = index === 0 || index === 3 ? 0.48 : 0.78;
      const points = [new Vector3(baseX, 0, side * 0.15),
        new Vector3(baseX - 0.25, 0.14, side * 0.45),
        new Vector3(tipX - 0.18, 0.08, side * reach),
        new Vector3(tipX, -0.08, side * (reach + 0.08))];
      tendril(`shadow-spine-${side}-${index}`, shadowRoot, black, points, 0.105);
      // Faint dorsal ridges keep the black silhouette readable against space.
      tendril(`shadow-spine-ridge-${side}-${index}`, shadowRoot, ridge,
        points.map(point => point.add(new Vector3(0, 0.025, 0))), 0.018);
    }
  }

  // Static models share one draw per material; hulls remain separate GUI anchors.
  for (const [root, anchor] of [[vorlonRoot, vorlonAnchor], [shadowRoot, shadowAnchor]] as const) {
    for (const mat of [gold, olive, teal, black, ridge]) {
      const group = parts.filter(mesh => mesh.parent === root && mesh !== anchor && mesh.material === mat);
      if (!group.length) continue;
      for (const mesh of group) { mesh.parent = null; mesh.computeWorldMatrix(true); }
      const merged = Mesh.MergeMeshes(group, true, true);
      if (merged) { merged.parent = root; merged.isPickable = false; }
    }
  }
  return { vorlon: { root: vorlonRoot, anchor: vorlonAnchor }, shadow: { root: shadowRoot, anchor: shadowAnchor } };
}
