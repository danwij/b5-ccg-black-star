import { Texture } from "pixi.js";
import { CARD_FRAME_HEIGHT, CARD_FRAME_WIDTH } from "@b5/card-catalog/face";

export const CARD_TEXT_TEXTURES = ["Original", "Soft", "Muted"] as const;
export type CardTextTexture = (typeof CARD_TEXT_TEXTURES)[number];
const STORAGE_KEY = "b5.preview.cardTextTexture";
const cache = new Map<string, Texture>();

function load(): CardTextTexture {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return CARD_TEXT_TEXTURES.find((value) => value === saved) ?? "Original";
  } catch { return "Original"; }
}
let current = load();
export function getCardTextTexture(): CardTextTexture { return current; }
export function cycleCardTextTexture(): void {
  current = CARD_TEXT_TEXTURES[(CARD_TEXT_TEXTURES.indexOf(current) + 1) % CARD_TEXT_TEXTURES.length];
  try { localStorage.setItem(STORAGE_KEY, current); }
  catch { /* The current visit still keeps the choice. */ }
}

/** Attenuate the existing frame pixels, feathering back to the untouched frame edges. */
export function softenFramePixels(pixels: Uint8ClampedArray, width: number, height: number, setting: CardTextTexture): void {
  if (setting === "Original") return;
  const contrast = setting === "Soft" ? 0.55 : 0.25;
  const lift = setting === "Soft" ? 0.36 : 0.63;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cardX = x * CARD_FRAME_WIDTH / width;
      const cardY = y * CARD_FRAME_HEIGHT / height;
      const weight = Math.max(0, Math.min(1, (cardX - 12) / 12, (344 - cardX) / 12, (cardY - 286) / 12, (476 - cardY) / 12));
      if (!weight) continue;
      const i = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        const original = pixels[i + channel];
        pixels[i + channel] = original + weight * (original * contrast + lift * 255 - original);
      }
    }
  }
}

/** Cache processed frame chrome only. Portraits and text are composed afterwards. */
export function readableFrameTexture(source: Texture, setting: CardTextTexture): Texture {
  if (setting === "Original") return source;
  const key = `${source.uid}:${setting}`;
  const existing = cache.get(key);
  if (existing) return existing;
  const canvas = document.createElement("canvas");
  canvas.width = CARD_FRAME_WIDTH;
  canvas.height = CARD_FRAME_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) return source;
  ctx.drawImage(source.source.resource as CanvasImageSource, 0, 0, canvas.width, canvas.height);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  softenFramePixels(image.data, canvas.width, canvas.height, setting);
  ctx.putImageData(image, 0, 0);
  const result = Texture.from(canvas);
  cache.set(key, result);
  return result;
}
