import { Color3, DynamicTexture, GlowLayer, Mesh, MeshBuilder, StandardMaterial, TransformNode, Vector3, type Scene } from "@babylonjs/core";
import { viewPoint, type CameraFrame } from "./poses";

export function crystalColumnSlot(seat: "player" | "opponent", camera: CameraFrame, width: number, height: number) {
  const pixelWidth = Math.min(160, Math.max(100, (width - 312) * 0.2));
  const x = -1 + (292 + 16 + pixelWidth / 2) * 2 / Math.max(1, width);
  const y = (seat === "player" ? -1 : 1) * Math.min(0.32, 190 / Math.max(1, height));
  const depth = camera.radius * 0.7;
  return { position: viewPoint(camera, x, y, depth), scale: pixelWidth / Math.max(1, width) * 2 * depth * camera.tanX / 2.1 };
}

export interface CrystalInfluence {
  seatId: string;
  name: string;
  seat: "player" | "opponent";
  rating: number;
  available: number;
  applied: number;
  temporary: number;
}

export function crystalSlots(value: CrystalInfluence) {
  const slots: Array<{ id: string; spent: boolean; temporary: boolean; position: Vector3 }> = [];
  const position = (index: number, spent: boolean, temporary: boolean) => new Vector3(
    0.85 - (spent ? 1.25 : 0) - (index % 4) * 0.18,
    0.18 + Math.floor(index / 16) * 0.14,
    -0.3 + Math.floor(index % 16 / 4) * 0.18 + (temporary ? -0.45 : 0),
  );
  for (let index = 0; index < value.available + value.applied; index++) {
    const spent = index < value.applied;
    slots.push({ id: `${value.seatId}:${index}`, spent, temporary: false,
      position: position(spent ? index : index - value.applied, spent, false) });
  }
  for (let index = 0; index < value.temporary; index++)
    slots.push({ id: `${value.seatId}:temporary:${index}`, spent: false, temporary: true, position: position(index, false, true) });
  return slots;
}

export function crystalLabel(value: CrystalInfluence): string {
  return `${value.name}\n${value.available}/${value.rating}${value.temporary ? `  +${value.temporary} temp` : ""}\nAvailable     Spent`;
}

/** Persistent, depth-tested memory crystals; updates retarget existing meshes rather than replaying history. */
export class InfluenceCrystals {
  private readonly roots = new Map<string, { root: TransformNode; seat: "player" | "opponent" }>();
  private readonly tokens = new Map<string, { mesh: Mesh; from: Vector3; target: Vector3; elapsed: number }>();
  private readonly labels = new Map<string, { mesh: Mesh; texture: DynamicTexture; value: string }>();
  private readonly bright: StandardMaterial;
  private readonly dim: StandardMaterial;
  private readonly temporary: StandardMaterial;
  private readonly glow: GlowLayer | null;
  private initialized = false;

  constructor(private readonly scene: Scene, quality: "full" | "reduced" = "full", private readonly showLabels = true) {
    const material = (name: string, color: Color3, emission: number) => {
      const mat = new StandardMaterial(name, scene);
      mat.diffuseColor = color; mat.emissiveColor = color.scale(emission);
      mat.specularColor = new Color3(0.8, 0.95, 1); mat.specularPower = 80;
      return mat;
    };
    this.bright = material("memory-crystal-lit", new Color3(0.18, 0.75, 1), 0.85);
    this.dim = material("memory-crystal-spent", new Color3(0.12, 0.23, 0.3), 0.06);
    this.temporary = material("memory-crystal-temporary", new Color3(0.9, 0.64, 0.18), 0.7);
    this.glow = quality === "full" ? new GlowLayer("memory-crystal-glow", scene, { mainTextureFixedSize: 256, blurKernelSize: 16 }) : null;
    if (this.glow) this.glow.intensity = 0.45;
    if (this.glow) this.glow.customEmissiveColorSelector = (_mesh, _subMesh, material, result) => {
      const color = material === this.bright ? this.bright.emissiveColor : material === this.temporary ? this.temporary.emissiveColor : Color3.Black();
      result.set(color.r, color.g, color.b, 1);
    };
  }

  sync(values: readonly CrystalInfluence[], reducedMotion: boolean): void {
    const keep = new Set<string>();
    for (const value of values) {
      let group = this.roots.get(value.seatId);
      if (!group) {
        group = { root: new TransformNode(`crystal-piles:${value.seatId}`, this.scene), seat: value.seat };
        this.roots.set(value.seatId, group);
      }
      group.seat = value.seat;
      for (const slot of crystalSlots(value)) {
        keep.add(slot.id);
        let token = this.tokens.get(slot.id);
        if (!token) {
          const mesh = MeshBuilder.CreatePolyhedron(`memory-crystal:${slot.id}`, { type: 1, sizeX: 0.11, sizeY: 0.3, sizeZ: 0.1, flat: true }, this.scene);
          mesh.isPickable = false;
          mesh.parent = group.root;
          mesh.rotation.set(0.85, this.tokens.size * 1.7, 0.25);
          mesh.position.copyFrom(slot.position);
          token = { mesh, from: slot.position.clone(), target: slot.position.clone(), elapsed: 500 };
          this.tokens.set(slot.id, token);
        }
        if (!token.target.equals(slot.position)) {
          token.from.copyFrom(token.mesh.position); token.target.copyFrom(slot.position); token.elapsed = 0;
        }
        token.mesh.material = slot.spent ? this.dim : slot.temporary ? this.temporary : this.bright;
        if (slot.spent) this.glow?.removeIncludedOnlyMesh(token.mesh);
        else this.glow?.addIncludedOnlyMesh(token.mesh);
        if (!this.initialized || reducedMotion) { token.mesh.position.copyFrom(token.target); token.elapsed = 500; }
      }
      if (this.showLabels) this.syncLabel(value);
    }
    for (const [id, token] of this.tokens) if (!keep.has(id)) {
      this.glow?.removeIncludedOnlyMesh(token.mesh); token.mesh.dispose(); this.tokens.delete(id);
    }
    for (const [id, label] of this.labels) if (!values.some(value => value.seatId === id)) {
      label.texture.dispose(); label.mesh.dispose(false, true); this.labels.delete(id);
    }
    for (const [id, group] of this.roots) if (!values.some(value => value.seatId === id)) {
      group.root.dispose(); this.roots.delete(id);
    }
    this.initialized = true;
  }

  update(dt: number, reducedMotion: boolean): void {
    for (const token of this.tokens.values()) {
      if (token.elapsed >= 500) continue;
      token.elapsed = reducedMotion ? 500 : Math.min(500, token.elapsed + Math.max(0, dt));
      const t = token.elapsed / 500, eased = t * t * (3 - 2 * t);
      Vector3.LerpToRef(token.from, token.target, eased, token.mesh.position);
      token.mesh.position.y += Math.sin(t * Math.PI) * 0.38;
    }
  }

  layout(camera: CameraFrame, width: number, height: number): void {
    for (const group of this.roots.values()) {
      const slot = crystalColumnSlot(group.seat, camera, width, height);
      group.root.position.copyFromFloats(slot.position.x, slot.position.y, slot.position.z);
      group.root.scaling.setAll(slot.scale);
    }
  }

  private syncLabel(value: CrystalInfluence): void {
    let label = this.labels.get(value.seatId);
    if (!label) {
      const mesh = MeshBuilder.CreatePlane(`crystal-score:${value.seatId}`, { width: 2.1, height: 0.7 }, this.scene);
      mesh.billboardMode = Mesh.BILLBOARDMODE_ALL; mesh.isPickable = false;
      mesh.parent = this.roots.get(value.seatId)!.root;
      const texture = new DynamicTexture(`crystal-score-text:${value.seatId}`, { width: 672, height: 224 }, this.scene, false);
      texture.hasAlpha = true;
      const material = new StandardMaterial(`crystal-score-material:${value.seatId}`, this.scene);
      material.diffuseTexture = texture; material.useAlphaFromDiffuseTexture = true;
      material.disableLighting = true; material.emissiveColor = Color3.White(); mesh.material = material;
      label = { mesh, texture, value: "" }; this.labels.set(value.seatId, label);
    }
    label.mesh.position.set(-0.1, 0.1, 0.95);
    const text = crystalLabel(value);
    if (text === label.value) return;
    label.value = text;
    const ctx = label.texture.getContext() as CanvasRenderingContext2D;
    ctx.clearRect(0, 0, 672, 224); ctx.textAlign = "center";
    ctx.fillStyle = "#d7eaf6"; ctx.font = "26px Arial"; ctx.fillText(value.name, 336, 34, 650);
    ctx.fillStyle = "#ffffff"; ctx.font = "bold 78px Arial"; ctx.fillText(`${value.available}/${value.rating}`, 336, 116);
    ctx.fillStyle = "#a8d7ed"; ctx.font = "25px Arial";
    ctx.fillText("Available                 Spent", 336, 162);
    if (value.temporary) { ctx.fillStyle = "#f3ce83"; ctx.fillText(`+${value.temporary} temporary`, 336, 202); }
    // Canvas rows run downward; Babylon plane UVs require the normal Y-flipped upload.
    label.texture.update(true);
  }

  dispose(): void {
    for (const token of this.tokens.values()) token.mesh.dispose();
    for (const label of this.labels.values()) { label.texture.dispose(); label.mesh.dispose(false, true); }
    this.tokens.clear(); this.labels.clear(); this.glow?.dispose();
    for (const group of this.roots.values()) group.root.dispose();
    this.roots.clear();
    this.bright.dispose(); this.dim.dispose(); this.temporary.dispose();
  }
}
