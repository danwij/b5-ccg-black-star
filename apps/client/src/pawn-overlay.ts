import { Container, Graphics, Sprite, Texture } from "pixi.js";
import { ART_WINDOW, CARD_FRAME_HEIGHT, CARD_FRAME_WIDTH, TEXT_AREA, TYPE_BAR } from "@b5/card-catalog/face";

export const PAWN_OVERLAY_AREA = {
  x: 0, y: 0, width: CARD_FRAME_WIDTH, height: CARD_FRAME_HEIGHT,
} as const;

/** Clear the backgrounds too: drawing text above fabric still leaves it hard to read. */
export const PAWN_TEXT_CLEAR_AREAS = [
  { x: 18, y: 4, width: CARD_FRAME_WIDTH - 36, height: ART_WINDOW.y - 4 },
  { x: 0, y: TYPE_BAR.y, width: CARD_FRAME_WIDTH, height: TYPE_BAR.height },
  { x: TEXT_AREA.x - 6, y: TEXT_AREA.y - 6, width: TEXT_AREA.width + 12, height: TEXT_AREA.bottom - TEXT_AREA.y + 12 },
] as const;

/** Deterministic woven fibres, with transparent gaps rather than a solid colour wash. */
export function pawnTexturePixels(): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(CARD_FRAME_WIDTH * CARD_FRAME_HEIGHT * 4);
  let seed = 0x5041574e;
  for (let y = 0; y < CARD_FRAME_HEIGHT; y++) {
    for (let x = 0; x < CARD_FRAME_WIDTH; x++) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      const grain = (seed >>> 0) / 0xffffffff;
      // Alternating over/under threads create a fine twill, with irregular fibre grain.
      const warp = x % 6 < 2;
      const weft = y % 6 < 2;
      const raised = (Math.floor(x / 6) + Math.floor(y / 6)) % 4 < 2;
      const light = raised ? warp : weft;
      const dark = raised ? weft && !warp : warp && !weft;
      const i = (y * CARD_FRAME_WIDTH + x) * 4;
      pixels[i] = light ? 218 : 53;
      pixels[i + 1] = light ? 188 : 24;
      pixels[i + 2] = light ? 239 : 75;
      pixels[i + 3] = light ? 36 + grain * 36 : dark ? 36 + grain * 46 : grain * 12;
      // Feather outside the protected rectangles; their interiors remain fully clear.
      for (const area of PAWN_TEXT_CLEAR_AREAS) {
        const distance = Math.max(area.x - x, x - (area.x + area.width), area.y - y, y - (area.y + area.height), 0);
        pixels[i + 3] *= Math.min(1, distance / 6);
      }
    }
  }
  return pixels;
}

let sharedTexture: Texture | undefined;
function pawnTexture(): Texture {
  if (sharedTexture) return sharedTexture;
  // No canvas exists during server-side geometry checks.
  if (typeof document === "undefined") return Texture.EMPTY;
  const canvas = document.createElement("canvas");
  canvas.width = CARD_FRAME_WIDTH;
  canvas.height = CARD_FRAME_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Texture.EMPTY;
  const image = ctx.createImageData(canvas.width, canvas.height);
  image.data.set(pawnTexturePixels());
  ctx.putImageData(image, 0, 0);
  sharedTexture = Texture.from(canvas);
  return sharedTexture;
}

/** Shared raster fabric across artwork and frame, with clear printed text backgrounds. */
export function pawnOverlay(scale: number, sealOffsetY = 0): Container {
  const root = new Container();
  root.label = "pawn-compromised-overlay";
  root.eventMode = "none";
  root.scale.set(scale);
  const fabric = new Sprite(pawnTexture());
  fabric.label = "pawn-fabric-texture";
  fabric.width = PAWN_OVERLAY_AREA.width;
  fabric.height = PAWN_OVERLAY_AREA.height;
  root.addChild(fabric);

  // Keep the state seal in the portrait, away from printed labels and abilities.
  const seal = new Graphics();
  const cx = ART_WINDOW.x + ART_WINDOW.width - 29, cy = ART_WINDOW.y + 30 + sealOffsetY;
  seal.circle(cx, cy, 20).fill({ color: 0x241135, alpha: 0.72 })
    .stroke({ color: 0xe8cbff, alpha: 0.9, width: 1.2 });
  seal.circle(cx, cy - 8, 5).fill({ color: 0xf2dfff, alpha: 0.95 });
  seal.poly([cx - 3, cy - 2, cx + 3, cy - 2, cx + 7, cy + 8, cx - 7, cy + 8])
    .fill({ color: 0xf2dfff, alpha: 0.95 });
  seal.roundRect(cx - 9, cy + 9, 18, 4, 1.5).fill({ color: 0xf2dfff, alpha: 0.95 });
  root.addChild(seal);
  return root;
}
