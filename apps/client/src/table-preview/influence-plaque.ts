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
    this.texture = new DynamicTexture(`${faction}-plaque-art`, { width: 1320, height: 496 }, scene, true);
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
    paintInfluencePlaque(ctx, this.faction, value);
    this.texture.update();
  }

  dispose(): void {
    this.texture.dispose();
    this.mesh.dispose(false, true);
  }
}

/** Shared original plaque artwork for scene markers and the combined canvas HUD. */
export function paintInfluencePlaque(ctx: CanvasRenderingContext2D, faction: InfluenceFaction, value: number): void {
    ctx.save();
    ctx.scale(2, 2);
    const b5 = faction === "babylon5Influence";
    const vorlon = faction === "vorlonInfluence";
    const accent = b5 ? "#d9bd75" : vorlon ? "#a9cf9c" : "#c398bb";
    ctx.clearRect(0, 0, 660, 248);
    const metal = ctx.createLinearGradient(0, 0, 0, 248);
    metal.addColorStop(0, b5 ? "#34465d" : vorlon ? "#3c4937" : "#382c40");
    metal.addColorStop(0.5, "#141c26");
    metal.addColorStop(1, "#090e16");
    const silhouette = () => {
      ctx.beginPath();
      if (b5) {
        ctx.moveTo(34, 12); ctx.lineTo(624, 12); ctx.lineTo(648, 36);
        ctx.lineTo(648, 210); ctx.lineTo(624, 234); ctx.lineTo(34, 234);
        ctx.lineTo(12, 210); ctx.lineTo(12, 36);
      } else if (vorlon) {
        ctx.moveTo(16, 124); ctx.bezierCurveTo(23, 17, 117, 0, 205, 20);
        ctx.bezierCurveTo(356, 42, 551, -8, 641, 48);
        ctx.bezierCurveTo(663, 111, 645, 197, 600, 220);
        ctx.bezierCurveTo(435, 250, 299, 211, 191, 235);
        ctx.bezierCurveTo(80, 250, 20, 221, 16, 124);
      } else {
        ctx.moveTo(12, 123); ctx.lineTo(31, 36); ctx.lineTo(87, 15);
        ctx.lineTo(176, 26); ctx.lineTo(206, 12); ctx.lineTo(610, 23);
        ctx.lineTo(648, 65); ctx.lineTo(633, 122); ctx.lineTo(648, 187);
        ctx.lineTo(610, 226); ctx.lineTo(206, 237); ctx.lineTo(176, 223);
        ctx.lineTo(87, 235); ctx.lineTo(31, 211);
      }
      ctx.closePath();
    };
    silhouette();
    ctx.fillStyle = metal; ctx.fill();
    const bevel = ctx.createLinearGradient(0, 12, 0, 238);
    bevel.addColorStop(0, b5 ? "#f3dca0" : vorlon ? "#e4d49a" : "#807789");
    bevel.addColorStop(0.22, b5 ? "#8c7040" : vorlon ? "#7c8751" : "#393545");
    bevel.addColorStop(0.52, "#10151c"); bevel.addColorStop(0.8, accent);
    bevel.addColorStop(1, "#080b12");
    ctx.strokeStyle = "#03060b"; ctx.lineWidth = 15; ctx.stroke();
    ctx.strokeStyle = bevel; ctx.lineWidth = 10; ctx.stroke();
    ctx.save(); silhouette(); ctx.clip();
    // Deterministic grain and machining give the metal scale without shimmering.
    for (let y = 26; y < 230; y += 3) {
      ctx.strokeStyle = y % 2 ? "#ffffff08" : "#00000018";
      ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(20, y); ctx.lineTo(642, y); ctx.stroke();
    }
    for (let i = 0; i < 15; i++) {
      const x = 205 + i * 29;
      ctx.beginPath();
      if (b5) {
        ctx.moveTo(x, 20); ctx.lineTo(x - 12, 38); ctx.lineTo(x - 12, 215); ctx.lineTo(x, 232);
      } else {
        ctx.moveTo(x, 14); ctx.bezierCurveTo(x - 45, 75, x + 45, 175, x, 237);
      }
      ctx.strokeStyle = "#00000099"; ctx.lineWidth = b5 ? 3 : 12; ctx.stroke();
      ctx.strokeStyle = b5 ? "#758ba844" : vorlon ? "#b5bd7044" : "#9b80ae33";
      ctx.lineWidth = b5 ? 1 : 3; ctx.stroke();
    }
    ctx.restore();

    // A recessed medallion carries the raised faction emblem.
    const medallion = ctx.createRadialGradient(90, 75, 8, 111, 123, 104);
    medallion.addColorStop(0, b5 ? "#45668c" : vorlon ? "#6a7540" : "#42324e");
    medallion.addColorStop(1, "#060b12");
    ctx.beginPath(); ctx.ellipse(111, 123, 88, 102, 0, 0, Math.PI * 2);
    ctx.fillStyle = medallion; ctx.fill();
    ctx.strokeStyle = bevel; ctx.lineWidth = 5; ctx.stroke();

    // Shield, organic Vorlon petals, and a spined Shadow silhouette.
    ctx.save(); ctx.translate(110, 115);
    const relief = ctx.createLinearGradient(-60, -80, 65, 82);
    relief.addColorStop(0, "#fff2c7"); relief.addColorStop(0.3, accent);
    relief.addColorStop(0.55, b5 ? "#846137" : vorlon ? "#626b38" : "#4d3b59");
    relief.addColorStop(0.75, accent); relief.addColorStop(1, "#29232c");
    ctx.strokeStyle = relief; ctx.fillStyle = relief; ctx.lineWidth = 5;
    ctx.shadowColor = "#000000"; ctx.shadowBlur = 5; ctx.shadowOffsetY = 4;
    if (b5) {
      ctx.beginPath(); ctx.moveTo(-61, -72); ctx.lineTo(61, -72);
      ctx.lineTo(56, 20); ctx.quadraticCurveTo(40, 58, 0, 82);
      ctx.quadraticCurveTo(-40, 58, -56, 20); ctx.closePath();
      ctx.fillStyle = "#1b3556"; ctx.fill(); ctx.stroke();
      ctx.save(); ctx.scale(0.85, 0.85); ctx.lineWidth = 2; ctx.stroke(); ctx.restore();
      ctx.fillStyle = relief;
      ctx.font = "bold 64px Georgia"; ctx.textAlign = "center"; ctx.fillText("B5", 0, 20);
      ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-27, 40); ctx.lineTo(27, 40); ctx.stroke();
    } else if (vorlon) {
      for (let i = 0; i < 5; i++) {
        ctx.save(); ctx.rotate(i * Math.PI * 2 / 5);
        ctx.beginPath(); ctx.moveTo(0, 8); ctx.bezierCurveTo(-58, -24, -33, -78, 0, -84);
        ctx.bezierCurveTo(30, -52, 29, -8, 0, 8); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(-17, -38, 0, -74);
        ctx.strokeStyle = "#273f32"; ctx.lineWidth = 2; ctx.stroke(); ctx.restore();
      }
      ctx.beginPath(); ctx.ellipse(0, 0, 13, 23, 0, 0, Math.PI * 2); ctx.fill();
    } else {
      for (const side of [-1, 1]) for (let i = 0; i < 4; i++) {
        ctx.beginPath(); ctx.moveTo(side * 10, -35 + i * 22);
        ctx.bezierCurveTo(side * 65, -70 + i * 25, side * 45, -10 + i * 24, side * 83, -65 + i * 44);
        ctx.lineWidth = 11 - i; ctx.stroke();
      }
      ctx.beginPath(); ctx.ellipse(0, 0, 23, 58, 0, 0, Math.PI * 2); ctx.fill();
      for (let y = -40; y <= 40; y += 12) {
        ctx.beginPath(); ctx.moveTo(-17, y); ctx.quadraticCurveTo(0, y + 12, 17, y);
        ctx.strokeStyle = "#17121e"; ctx.lineWidth = 3; ctx.stroke();
      }
    }
    ctx.restore();
    ctx.textAlign = "left"; ctx.fillStyle = accent;
    ctx.font = "bold 30px Georgia";
    ctx.fillText(b5 ? "BABYLON 5" : vorlon ? "VORLON" : "SHADOW", 212, 65);
    ctx.fillStyle = bevel; ctx.fillRect(207, 82, 416, 125);
    const glass = ctx.createLinearGradient(0, 88, 0, 201);
    glass.addColorStop(0, "#030710"); glass.addColorStop(0.55, b5 ? "#172b40" : vorlon ? "#1d3029" : "#251e30");
    glass.addColorStop(1, "#080c14");
    ctx.fillStyle = glass; ctx.fillRect(213, 88, 404, 113);
    ctx.fillStyle = "#ffffff09";
    ctx.beginPath(); ctx.moveTo(215, 90); ctx.lineTo(615, 90); ctx.lineTo(615, 112); ctx.lineTo(215, 153); ctx.fill();
    ctx.textAlign = "center"; ctx.fillStyle = "#f4ecda";
    const text = String(value);
    ctx.font = `bold ${text.length > 3 ? 60 : 83}px Georgia`;
    ctx.fillText(text, 415, 172, 380);
    if (b5) for (const x of [29, 631]) for (const y of [43, 202]) {
      ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fillStyle = bevel; ctx.fill();
      ctx.strokeStyle = "#14171c"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x - 3, y); ctx.lineTo(x + 3, y); ctx.stroke();
    }
    ctx.restore();
}
