import { Color3, DynamicTexture, Mesh, MeshBuilder, StandardMaterial, type Scene } from "@babylonjs/core";

export type InfluenceFaction = "babylon5Influence" | "vorlonInfluence" | "shadowInfluence";

/** Compact, depth-tested scene markers; never intercept card input. */
export class InfluencePlaque {
  readonly mesh: Mesh;
  private readonly texture: DynamicTexture;
  private value: number | null = null;

  constructor(private readonly faction: InfluenceFaction, scene: Scene, x: number, z: number) {
    this.mesh = MeshBuilder.CreatePlane(`${faction}-plaque`, { width: 1.65, height: 0.62 }, scene);
    this.mesh.position.set(x, 0.38, z);
    this.mesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
    this.mesh.isPickable = false;
    this.texture = new DynamicTexture(`${faction}-plaque-art`, { width: 660, height: 248 }, scene, false);
    this.texture.hasAlpha = true;
    const material = new StandardMaterial(`${faction}-plaque-metal`, scene);
    material.diffuseTexture = this.texture;
    material.emissiveColor = Color3.White();
    material.disableLighting = true;
    material.useAlphaFromDiffuseTexture = true;
    this.mesh.material = material;
    this.mesh.setEnabled(false);
  }

  update(value: number): void {
    if (value === this.value) return;
    this.value = value;
    const ctx = this.texture.getContext() as CanvasRenderingContext2D;
    const b5 = this.faction === "babylon5Influence";
    const vorlon = this.faction === "vorlonInfluence";
    const accent = b5 ? "#d9bd75" : vorlon ? "#a9cf9c" : "#c398bb";
    ctx.clearRect(0, 0, 660, 248);
    const metal = ctx.createLinearGradient(0, 0, 0, 248);
    metal.addColorStop(0, b5 ? "#34465d" : vorlon ? "#3c4937" : "#382c40");
    metal.addColorStop(0.5, "#141c26");
    metal.addColorStop(1, "#090e16");
    ctx.beginPath();
    ctx.moveTo(25, 8); ctx.lineTo(635, 8); ctx.lineTo(652, 30);
    ctx.lineTo(652, 218); ctx.lineTo(635, 240); ctx.lineTo(25, 240);
    ctx.lineTo(8, 218); ctx.lineTo(8, 30); ctx.closePath();
    ctx.fillStyle = metal; ctx.fill();
    ctx.strokeStyle = accent; ctx.lineWidth = 3; ctx.stroke();

    // Shield, organic Vorlon petals, and a spined Shadow silhouette.
    ctx.save(); ctx.translate(110, 115);
    ctx.strokeStyle = accent; ctx.fillStyle = accent; ctx.lineWidth = 5;
    if (b5) {
      ctx.beginPath(); ctx.moveTo(-61, -72); ctx.lineTo(61, -72);
      ctx.lineTo(56, 20); ctx.quadraticCurveTo(40, 58, 0, 82);
      ctx.quadraticCurveTo(-40, 58, -56, 20); ctx.closePath(); ctx.stroke();
      ctx.font = "bold 64px Georgia"; ctx.textAlign = "center"; ctx.fillText("B5", 0, 20);
    } else if (vorlon) {
      for (let i = 0; i < 5; i++) {
        ctx.save(); ctx.rotate(i * Math.PI * 2 / 5);
        ctx.beginPath(); ctx.moveTo(0, 8); ctx.bezierCurveTo(-58, -24, -33, -78, 0, -84);
        ctx.bezierCurveTo(30, -52, 29, -8, 0, 8); ctx.stroke(); ctx.restore();
      }
      ctx.beginPath(); ctx.ellipse(0, 0, 13, 23, 0, 0, Math.PI * 2); ctx.fill();
    } else {
      for (const side of [-1, 1]) for (let i = 0; i < 4; i++) {
        ctx.beginPath(); ctx.moveTo(side * 10, -35 + i * 22);
        ctx.bezierCurveTo(side * 65, -70 + i * 25, side * 45, -10 + i * 24, side * 83, -65 + i * 44);
        ctx.stroke();
      }
      ctx.beginPath(); ctx.ellipse(0, 0, 23, 58, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    ctx.textAlign = "left"; ctx.fillStyle = accent;
    ctx.font = "bold 30px Georgia";
    ctx.fillText(b5 ? "BABYLON 5" : vorlon ? "VORLON" : "SHADOW", 212, 65);
    ctx.fillStyle = "#080d15"; ctx.fillRect(211, 86, 408, 117);
    ctx.strokeStyle = accent; ctx.lineWidth = 1; ctx.strokeRect(211, 86, 408, 117);
    ctx.textAlign = "center"; ctx.fillStyle = "#f4ecda";
    const text = String(value);
    ctx.font = `bold ${text.length > 3 ? 60 : 83}px Georgia`;
    ctx.fillText(text, 415, 172, 380);
    this.texture.update();
  }

  dispose(): void {
    this.texture.dispose();
    this.mesh.dispose(false, true);
  }
}
