import { Color3, DynamicTexture, Mesh, MeshBuilder, StandardMaterial, TransformNode, Vector3, type InstancedMesh, type Scene } from "@babylonjs/core";
import { CARD_HEIGHT, projectNdc, viewPoint, type CameraFrame } from "./poses";

/** `left` is the room taken at the screen's left edge: the open menu's width by default, less while the menu is closed. */
/** With `right` the column stands at the right edge instead: the status panel has taken the left. */
export function crystalColumnSlot(seat: "player" | "opponent", camera: CameraFrame, width: number, height: number, left = 292, right = false) {
  // Size in CSS pixels: camera distance and high-DPI screens must not shrink
  // captions below 14px. The crystals share this scale and column alignment.
  const pixelWidth = Math.min(Math.max(64, width - 324), Math.min(280, Math.max(220, (width - 312) * 0.2)));
  const x = (right ? -1 : 1) * (-1 + ((right ? 0 : left) + 16 + pixelWidth / 2) * 2 / Math.max(1, width));
  // Anchor the entire opponent group to the far supporting row, on the board
  // plane. This leaves room for the label below the crystals above the divider.
  const opponentAnchor = projectNdc({ x: 0, y: 0.15, z: -CARD_HEIGHT * 2.5 }, camera);
  // At the right your deck and discard pile lie under your group, so it stands a little higher there.
  const y = seat === "opponent" ? opponentAnchor.y : -Math.min(0.32, 190 / Math.max(1, height)) + (right ? 140 / Math.max(1, height) : 0);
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
  return `${value.name}\n${value.available}/${value.rating}${value.temporary ? `  +${value.temporary} temp` : ""}\nPower: ${value.power ?? value.rating}`;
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
  /** Public scene objects only; used to outline the visible resource display. */
  getDisplayNodes(seat: "player" | "opponent"): TransformNode[] {
    return [...this.roots].filter(([, group]) => group.seat === seat)
      .flatMap(([id, group]) => [group.root, ...(this.labels.has(id) ? [this.labels.get(id)!.mesh] : [])]);
  }
  private readonly roots = new Map<string, { root: TransformNode; seat: "player" | "opponent" }>();
  private readonly tokens = new Map<string, { mesh: InstancedMesh; from: Vector3; target: Vector3; elapsed: number }>();
  private readonly sources = new Map<StandardMaterial, Mesh>();
  private readonly labels = new Map<string, { mesh: Mesh; texture: DynamicTexture; value: string; pixelWidth: number }>();
  private readonly bright: StandardMaterial;
  private readonly dim: StandardMaterial;
  private readonly temporary: StandardMaterial;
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
    // Light the entire faceted crystal. A faint, UV-mapped vein was almost
    // invisible on these small polyhedra, especially in reduced graphics mode.
    this.bright = material("memory-crystal-lit", new Color3(0.22, 0.62, 0.85), 1.25);
    this.dim = material("memory-crystal-spent", new Color3(0.07, 0.1, 0.14), 0);
    this.temporary = material("memory-crystal-temporary", new Color3(0.95, 0.65, 0.22), 1.25);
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
        const material = slot.spent ? this.dim : slot.temporary ? this.temporary : this.bright;
        let token = this.tokens.get(slot.id);
        if (!token) {
          const mesh = this.crystalInstance(slot.id, material);
          mesh.parent = group.root;
          mesh.rotation.set(0.3, 0, 0.12);
          mesh.position.copyFrom(slot.position);
          token = { mesh, from: slot.position.clone(), target: slot.position.clone(), elapsed: 500 };
          this.tokens.set(slot.id, token);
        }
        if (!token.target.equals(slot.position)) {
          token.from.copyFrom(token.mesh.position); token.target.copyFrom(slot.position); token.elapsed = 0;
        }
        if (token.mesh.material !== material) {
          // Instances inherit their source material. Retarget without restarting
          // the token's movement or changing its displayed transform.
          const previous = token.mesh, mesh = this.crystalInstance(slot.id, material);
          mesh.parent = previous.parent;
          mesh.position.copyFrom(previous.position); mesh.rotation.copyFrom(previous.rotation);
          mesh.scaling.copyFrom(previous.scaling);
          previous.dispose(); token.mesh = mesh;
        }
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

  private crystalInstance(id: string, material: StandardMaterial): InstancedMesh {
    let source = this.sources.get(material);
    if (!source) {
      const shared = this.sources.values().next().value;
      source = shared ? shared.clone(`crystal-source:${material.name}`, null, true)! :
        MeshBuilder.CreatePolyhedron(`crystal-source:${material.name}`,
          { type: 1, sizeX: 0.065, sizeY: 0.19, sizeZ: 0.06, flat: true }, this.scene);
      source.material = material; source.isVisible = false; source.isPickable = false;
      this.sources.set(material, source);
    }
    const mesh = source.createInstance(`memory-crystal:${id}`);
    mesh.isPickable = false;
    return mesh;
  }

  update(dt: number, reducedMotion: boolean): void {
    if (!reducedMotion && this.shimmerEnabled) this.shimmerTime += Math.min(Math.max(dt, 0), 100);
    const shimmer = reducedMotion || !this.shimmerEnabled ? 1.25 : 1.25 + Math.sin(this.shimmerTime / 1700) * 0.08;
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

  layout(camera: CameraFrame, width: number, height: number, left?: number, right = false): void {
    for (const [seatId, group] of this.roots) {
      group.root.setEnabled(width >= 900);
      this.labels.get(seatId)?.mesh.setEnabled(width >= 900);
      const slot = crystalColumnSlot(group.seat, camera, width, height, left, right);
      group.root.position.copyFromFloats(slot.position.x, slot.position.y, slot.position.z);
      group.root.scaling.setAll(slot.scale);
      const label = this.labels.get(seatId);
      if (!label) continue;
      const pixelWidth = slot.scale * 2.1 / (2 * projectNdc(slot.position, camera).depth * camera.tanX) * width;
      const pixelHeight = Math.max(220, pixelWidth) * 300 / 440;
      if (Math.abs(label.pixelWidth - pixelWidth) > 0.01) {
        label.pixelWidth = pixelWidth;
        const value = this.values.find(value => value.seatId === seatId);
        if (value) this.syncLabel(value);
      }
      const dividerY = (1 - projectNdc({x:0,y:0,z:0}, camera).y) * height / 2;
      const bottom = group.seat === "opponent" ? dividerY - 12 : height * 0.81;
      const top = group.seat === "opponent" ? 12 : dividerY + 24;
      const tokens = [...this.tokens.values()].filter(token => token.mesh.parent === group.root);
      const bounds = () => {
        let min = height, max = 0;
        for (const token of tokens) {
          token.mesh.computeWorldMatrix(true);
          for (const point of token.mesh.getBoundingInfo().boundingBox.vectorsWorld) {
            const y = (1 - projectNdc(point, camera).y) * height / 2;
            min = Math.min(min, y); max = Math.max(max, y);
          }
        }
        return tokens.length ? {min,max} : {min:top,max:top};
      };
      let grid = bounds();
      const gridSpace = Math.max(24, bottom - top - pixelHeight - 8);
      if (grid.max - grid.min > gridSpace) {
        group.root.scaling.scaleInPlace(gridSpace / (grid.max - grid.min));
        grid = bounds();
      }
      const shift = Math.max(top - grid.min, Math.min(0, bottom - pixelHeight - 8 - grid.max));
      const root = projectNdc(group.root.position, camera);
      const moved = viewPoint(camera, root.x, root.y - shift * 2 / height, root.depth);
      group.root.position.copyFromFloats(moved.x,moved.y,moved.z);
      grid = bounds();
      // Labels have their own screen size instead of inheriting table perspective
      // or the grid's fit scale. They remain depth-tested scene surfaces.
      const centreY = Math.min(bottom - pixelHeight / 2, grid.max + 8 + pixelHeight / 2);
      // Keep the entire billboard above the tabletop: a lower screen position
      // at the grid's depth would push its lower lines through the table plane.
      const labelDepth = root.depth * 0.65;
      const position = viewPoint(camera, root.x, 1 - centreY * 2 / height, labelDepth);
      label.mesh.position.copyFromFloats(position.x,position.y,position.z);
      const labelScale = slot.scale * labelDepth / root.depth;
      label.mesh.scaling.set(labelScale, labelScale * Math.max(1,220/pixelWidth), labelScale);
    }
  }

  /** Pick the actual billboard transform, including viewport/camera changes. */
  powerAt(x: number, y: number): CrystalInfluence | undefined {
    const pick = this.scene.pick(x, y, mesh => Boolean(mesh.metadata?.powerSeatId), false, this.scene.getCameraByName("preview-camera") ?? this.scene.activeCamera);
    const id = pick?.pickedMesh?.metadata?.powerSeatId;
    return this.values.find(value => value.seatId === id);
  }

  private syncLabel(value: CrystalInfluence): void {
    let label = this.labels.get(value.seatId);
    if (!label) {
      const mesh = MeshBuilder.CreatePlane(`crystal-score:${value.seatId}`, { width: 2.1, height: 2.1 * 300 / 440 }, this.scene);
      mesh.billboardMode = Mesh.BILLBOARDMODE_ALL; mesh.isPickable = true;
      mesh.metadata = { powerSeatId: value.seatId };
      const texture = new DynamicTexture(`crystal-score-text:${value.seatId}`, { width: 440, height: 300 }, this.scene, false);
      texture.hasAlpha = true;
      const material = new StandardMaterial(`crystal-score-material:${value.seatId}`, this.scene);
      material.diffuseTexture = texture; material.useAlphaFromDiffuseTexture = true;
      material.disableLighting = true; material.emissiveColor = Color3.White(); mesh.material = material;
      label = { mesh, texture, value: "", pixelWidth: 220 }; this.labels.set(value.seatId, label);
    }
    const text = `${label.pixelWidth}:${crystalLabel(value)}`;
    if (text === label.value) return;
    label.value = text;
    const ctx = label.texture.getContext() as CanvasRenderingContext2D;
    ctx.clearRect(0, 0, 440, 300); ctx.textAlign = "center";
    // On phone-width boards the two resource columns can overlap. Keep the
    // compact readout legible above table models, while crystals stay on-table.
    label.mesh.renderingGroupId = label.pixelWidth < 220 ? 1 : 0;
    if (label.pixelWidth < 220) {
      ctx.fillStyle = "#0b1824"; ctx.fillRect(0,0,440,300);
    }
    // An outline keeps labels readable over both the bright planet and table.
    ctx.lineJoin = "round"; ctx.strokeStyle = "#071018"; ctx.lineWidth = 4;
    const line = (text: string, y: number, font: string, color: string) => {
      ctx.font = font; ctx.fillStyle = color;
      let shown = text;
      while (shown.length > 1 && ctx.measureText(shown).width > 420)
        shown = shown.replace(/…$/, "").slice(0, -1) + "…";
      ctx.strokeText(shown, 220, y); ctx.fillText(shown, 220, y);
    };
    // Compact screens retain the same font sizes in CSS pixels; use shorter,
    // stacked captions rather than squeezing the lettering to the column width.
    const fontScale = Math.max(1,220/label.pixelWidth);
    const font = (size: number, bold = false) => `${bold ? "bold " : ""}${size*fontScale}px Arial`;
    if (label.pixelWidth < 220) {
      // The texture stretches vertically with the compact column, so keep
      // vertical font dimensions constant while widening glyphs in texture space.
      ctx.save(); ctx.scale(1,1/fontScale);
      const compactLine = (text: string,y: number,size: number,bold=false,color="#c6e6f4") => line(text,y*fontScale,font(size,bold),color);
      compactLine(value.seat === "player" ? "You" : "Opponent",32,28);
      compactLine(`${value.available}/${value.rating}`,90,56,true,"#ffffff");
      if(value.temporary)compactLine(`+${value.temporary} temp`,150,28,false,"#f3ce83");
      compactLine("Power",210,28);
      compactLine(String(value.power??value.rating),270,44,true,"#ffffff");
      ctx.restore();
    } else {
      line(value.name, 40, "32px Arial", "#d7eaf6");
      line(`${value.available}/${value.rating}`, 108, "bold 64px Arial", "#ffffff");
      if (value.temporary) line(`+${value.temporary} temporary`, 158, "28px Arial", "#f3ce83");
      line(`Power: ${value.power ?? value.rating}`, 216, "bold 44px Arial", "#ffffff");
      line("Hover / click for details", 270, "28px Arial", "#c6e6f4");
    }
    // Canvas rows run downward; Babylon plane UVs require the normal Y-flipped upload.
    label.texture.update(true);
  }

  dispose(): void {
    for (const token of this.tokens.values()) token.mesh.dispose();
    for (const label of this.labels.values()) { label.texture.dispose(); label.mesh.dispose(false, true); }
    this.tokens.clear(); this.labels.clear();
    for (const source of this.sources.values()) source.dispose();
    this.sources.clear();
    for (const group of this.roots.values()) group.root.dispose();
    this.roots.clear();
    this.bright.dispose(); this.dim.dispose(); this.temporary.dispose();
  }
}
