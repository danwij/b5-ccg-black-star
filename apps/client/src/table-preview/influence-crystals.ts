import { Color3, DynamicTexture, Mesh, MeshBuilder, RawTexture, StandardMaterial, Texture, TransformNode, Vector3, type Scene } from "@babylonjs/core";
import { CARD_HEIGHT, projectNdc, viewPoint, type CameraFrame } from "./poses";

export function crystalColumnSlot(seat: "player" | "opponent", camera: CameraFrame, width: number, height: number) {
  const pixelWidth = Math.min(160, Math.max(100, (width - 312) * 0.2));
  const x = -1 + (292 + 16 + pixelWidth / 2) * 2 / Math.max(1, width);
  // Anchor the entire opponent group to the far supporting row, on the board
  // plane. This leaves room for the label below the crystals above the divider.
  const opponentAnchor = projectNdc({ x: 0, y: 0.15, z: -CARD_HEIGHT * 2.5 }, camera);
  const y = seat === "opponent" ? opponentAnchor.y : -Math.min(0.32, 190 / Math.max(1, height));
  const depth = seat === "opponent" ? opponentAnchor.depth : camera.radius * 0.7;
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
  power?: number;
  powerBreakdown?: Array<{label:string;amount:number}>;
}

export function crystalSlots(value: CrystalInfluence) {
  const slots: Array<{ id: string; spent: boolean; temporary: boolean; position: Vector3 }> = [];
  // One layer on the tabletop, five per row. Readiness changes material only.
  const position = (index: number) => new Vector3(
    0.72 - (index % 5) * 0.36,
    0.18,
    -0.3 + Math.floor(index / 5) * 0.32,
  );
  for (let index = 0; index < value.available + value.applied; index++) {
    const spent = index < value.applied;
    slots.push({ id: `${value.seatId}:${index}`, spent, temporary: false,
      position: position(index) });
  }
  for (let index = 0; index < value.temporary; index++)
    slots.push({ id: `${value.seatId}:temporary:${index}`, spent: false, temporary: true,
      position: position(value.available + value.applied + index) });
  return slots;
}

export function crystalLabel(value: CrystalInfluence): string {
  return `${value.name}\n${value.available}/${value.rating}${value.temporary ? `  +${value.temporary} temp` : ""}\nLit: Ready   Dim: Spent\nPower: ${value.power ?? value.rating}`;
}

export function powerCalculationText(value: CrystalInfluence): string {
  const rows = value.powerBreakdown;
  return [`${value.name} — Power ${value.power ?? value.rating}`,
    ...(rows?.length ? rows.map(row => `${row.amount > 0 ? "+" : ""}${row.amount}  ${row.label}`)
      : ["Detailed calculation is unavailable in this snapshot."]),
    `Total: ${value.power ?? value.rating}`].join("\n\n");
}

/** Persistent, depth-tested memory crystals; updates retarget existing meshes rather than replaying history. */
export class InfluenceCrystals {
  private readonly roots = new Map<string, { root: TransformNode; seat: "player" | "opponent" }>();
  private readonly tokens = new Map<string, { mesh: Mesh; from: Vector3; target: Vector3; elapsed: number }>();
  private readonly labels = new Map<string, { mesh: Mesh; texture: DynamicTexture; value: string }>();
  private readonly bright: StandardMaterial;
  private readonly dim: StandardMaterial;
  private readonly temporary: StandardMaterial;
  private readonly shimmerTexture: RawTexture;
  private readonly shimmerEnabled: boolean;
  private shimmerTime = 0;
  private initialized = false;
  private values: readonly CrystalInfluence[] = [];

  constructor(private readonly scene: Scene, quality: "full" | "reduced" = "full", private readonly showLabels = true) {
    const material = (name: string, color: Color3, emission: number) => {
      const mat = new StandardMaterial(name, scene);
      mat.diffuseColor = color; mat.emissiveColor = color.scale(emission);
      mat.specularColor = new Color3(0.22, 0.28, 0.32); mat.specularPower = 48;
      return mat;
    };
    this.bright = material("memory-crystal-lit", new Color3(0.24, 0.46, 0.62), 0.12);
    this.dim = material("memory-crystal-spent", new Color3(0.12, 0.18, 0.23), 0);
    this.temporary = material("memory-crystal-temporary", new Color3(0.55, 0.4, 0.19), 0.12);
    // A narrow inner vein lights the face, without bloom washing out neighbouring crystals.
    const pixels = new Uint8Array(32 * 64 * 4);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 32; x++) {
      const core = Math.exp(-Math.pow((x - 15.5) / 4, 2) - Math.pow((y - 31.5) / 23, 2));
      const offset = (y * 32 + x) * 4;
      pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = Math.round(core * 255);
      pixels[offset + 3] = 255;
    }
    this.shimmerTexture = RawTexture.CreateRGBATexture(pixels, 32, 64, scene, false, false, Texture.BILINEAR_SAMPLINGMODE);
    this.bright.emissiveTexture = this.temporary.emissiveTexture = this.shimmerTexture;
    this.shimmerEnabled = quality === "full";
  }

  sync(values: readonly CrystalInfluence[], reducedMotion: boolean): void {
    this.values = values;
    const keep = new Set<string>();
    for (const value of values) {
      let group = this.roots.get(value.seatId);
      if (!group) {
        group = { root: new TransformNode(`crystal-grid:${value.seatId}`, this.scene), seat: value.seat };
        this.roots.set(value.seatId, group);
      }
      group.seat = value.seat;
      for (const slot of crystalSlots(value)) {
        keep.add(slot.id);
        let token = this.tokens.get(slot.id);
        if (!token) {
          const mesh = MeshBuilder.CreatePolyhedron(`memory-crystal:${slot.id}`, { type: 1, sizeX: 0.065, sizeY: 0.19, sizeZ: 0.06, flat: true }, this.scene);
          mesh.isPickable = false;
          mesh.parent = group.root;
          mesh.rotation.set(0.3, this.tokens.size * 1.7, 0.12);
          mesh.position.copyFrom(slot.position);
          token = { mesh, from: slot.position.clone(), target: slot.position.clone(), elapsed: 500 };
          this.tokens.set(slot.id, token);
        }
        if (!token.target.equals(slot.position)) {
          token.from.copyFrom(token.mesh.position); token.target.copyFrom(slot.position); token.elapsed = 0;
        }
        token.mesh.material = slot.spent ? this.dim : slot.temporary ? this.temporary : this.bright;
        if (!this.initialized || reducedMotion) { token.mesh.position.copyFrom(token.target); token.elapsed = 500; }
      }
      if (this.showLabels) this.syncLabel(value);
    }
    for (const [id, token] of this.tokens) if (!keep.has(id)) {
      token.mesh.dispose(); this.tokens.delete(id);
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
    if (!reducedMotion && this.shimmerEnabled) this.shimmerTime += Math.min(Math.max(dt, 0), 100);
    const shimmer = reducedMotion || !this.shimmerEnabled ? 0.12 : 0.12 + Math.sin(this.shimmerTime / 1700) * 0.025;
    this.bright.diffuseColor.scaleToRef(shimmer, this.bright.emissiveColor);
    this.temporary.diffuseColor.scaleToRef(shimmer, this.temporary.emissiveColor);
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

  /** Pick the actual billboard transform, including viewport/camera changes. */
  powerAt(x: number, y: number): CrystalInfluence | undefined {
    const pick = this.scene.pick(x, y, mesh => Boolean(mesh.metadata?.powerSeatId));
    const id = pick?.pickedMesh?.metadata?.powerSeatId;
    return this.values.find(value => value.seatId === id);
  }

  private syncLabel(value: CrystalInfluence): void {
    let label = this.labels.get(value.seatId);
    if (!label) {
      const mesh = MeshBuilder.CreatePlane(`crystal-score:${value.seatId}`, { width: 2.1, height: 0.95 }, this.scene);
      mesh.billboardMode = Mesh.BILLBOARDMODE_ALL; mesh.isPickable = true;
      mesh.metadata = { powerSeatId: value.seatId };
      mesh.parent = this.roots.get(value.seatId)!.root;
      const texture = new DynamicTexture(`crystal-score-text:${value.seatId}`, { width: 672, height: 304 }, this.scene, false);
      texture.hasAlpha = true;
      const material = new StandardMaterial(`crystal-score-material:${value.seatId}`, this.scene);
      material.diffuseTexture = texture; material.useAlphaFromDiffuseTexture = true;
      material.disableLighting = true; material.emissiveColor = Color3.White(); mesh.material = material;
      label = { mesh, texture, value: "" }; this.labels.set(value.seatId, label);
    }
    const lastRow = Math.max(0, Math.ceil((value.available + value.applied + value.temporary) / 5) - 1);
    label.mesh.position.set(0, 0.1, Math.max(1.08, lastRow * 0.32 + 0.53));
    const text = crystalLabel(value);
    if (text === label.value) return;
    label.value = text;
    const ctx = label.texture.getContext() as CanvasRenderingContext2D;
    ctx.clearRect(0, 0, 672, 304); ctx.textAlign = "center";
    ctx.fillStyle = "#d7eaf6"; ctx.font = "26px Arial"; ctx.fillText(value.name, 336, 34, 650);
    ctx.fillStyle = "#ffffff"; ctx.font = "bold 78px Arial"; ctx.fillText(`${value.available}/${value.rating}`, 336, 116);
    ctx.fillStyle = "#a8d7ed"; ctx.font = "25px Arial";
    ctx.fillText("Lit: Ready     Dim: Spent", 336, 162);
    if (value.temporary) { ctx.fillStyle = "#f3ce83"; ctx.fillText(`+${value.temporary} temporary`, 336, 202); }
    ctx.fillStyle = "#ffffff"; ctx.font = "bold 40px Arial";
    ctx.fillText(`Power: ${value.power ?? value.rating}`, 336, 253);
    ctx.fillStyle = "#a8d7ed"; ctx.font = "22px Arial";
    ctx.fillText("Hover or click for calculation", 336, 288);
    // Canvas rows run downward; Babylon plane UVs require the normal Y-flipped upload.
    label.texture.update(true);
  }

  dispose(): void {
    for (const token of this.tokens.values()) token.mesh.dispose();
    for (const label of this.labels.values()) { label.texture.dispose(); label.mesh.dispose(false, true); }
    this.tokens.clear(); this.labels.clear(); this.shimmerTexture.dispose();
    for (const group of this.roots.values()) group.root.dispose();
    this.roots.clear();
    this.bright.dispose(); this.dim.dispose(); this.temporary.dispose();
  }
}
