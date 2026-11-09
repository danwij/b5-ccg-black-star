import { Container, Graphics } from "pixi.js";
import { ABILITY_STACK, ART_WINDOW } from "@b5/card-catalog/face";

/** Portrait-only treatment: leave the entire ability column and all text untouched. */
export const PAWN_OVERLAY_AREA = {
  x: ABILITY_STACK.x + ABILITY_STACK.width + 8,
  y: ART_WINDOW.y + 4,
  width: ART_WINDOW.x + ART_WINDOW.width - (ABILITY_STACK.x + ABILITY_STACK.width + 8) - 4,
  height: ART_WINDOW.height - 8,
} as const;

/** A woven violet veil and pawn seal; geometry stays crisp at table/inspection sizes. */
export function pawnOverlay(scale: number): Container {
  const root = new Container();
  root.label = "pawn-compromised-overlay";
  root.eventMode = "none";
  root.position.set(PAWN_OVERLAY_AREA.x * scale, PAWN_OVERLAY_AREA.y * scale);
  root.scale.set(scale);
  const { width: w, height: h } = PAWN_OVERLAY_AREA;
  const mask = new Graphics().rect(0, 0, w, h).fill(0xffffff);
  const veil = new Container();
  veil.mask = mask;
  root.addChild(mask, veil);

  const tint = new Graphics().rect(0, 0, w, h).fill({ color: 0x732caa, alpha: 0.14 });
  veil.addChild(tint);
  const weave = new Graphics();
  for (let x = -h; x < w + h; x += 22) {
    weave.moveTo(x, 0).lineTo(x + h, h);
    weave.moveTo(x, 0).lineTo(x - h, h);
  }
  weave.stroke({ color: 0xd4a5ff, alpha: 0.19, width: 0.8 });
  veil.addChild(weave);
  const border = new Graphics().rect(1.5, 1.5, w - 3, h - 3)
    .stroke({ color: 0xd4a5ff, alpha: 0.65, width: 2 });
  veil.addChild(border);

  // A plain pawn silhouette, with no extra status label or rules text.
  const seal = new Graphics();
  const cx = w - 25, cy = 26;
  seal.circle(cx, cy, 20).fill({ color: 0x241135, alpha: 0.72 })
    .stroke({ color: 0xe8cbff, alpha: 0.9, width: 1.2 });
  seal.circle(cx, cy - 8, 5).fill({ color: 0xf2dfff, alpha: 0.95 });
  seal.poly([cx - 3, cy - 2, cx + 3, cy - 2, cx + 7, cy + 8, cx - 7, cy + 8])
    .fill({ color: 0xf2dfff, alpha: 0.95 });
  seal.roundRect(cx - 9, cy + 9, 18, 4, 1.5).fill({ color: 0xf2dfff, alpha: 0.95 });
  veil.addChild(seal);
  return root;
}
