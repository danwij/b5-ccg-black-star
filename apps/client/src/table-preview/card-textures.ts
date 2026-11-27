import { ArtworkWarmup } from "./artwork-warmup";
import { Assets, Application } from "pixi.js";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import { CARD_FRAME_HEIGHT, CARD_FRAME_WIDTH } from "@b5/card-catalog/face";
import { composeCard } from "../card-view";
import type { CardTextOutline } from "../card-text-outline";
import type { CardTextTexture } from "../card-text-texture";

/** Fixed face size. Height keeps the printed frame aspect. */
export const FACE_TEXTURE_WIDTH = 768;
export const BOARD_FACE_WIDTH = 512;
export const FACE_TEXTURE_HEIGHT = Math.round((FACE_TEXTURE_WIDTH * CARD_FRAME_HEIGHT) / CARD_FRAME_WIDTH);

const artworkWarmup = new ArtworkWarmup(url => Assets.load(url), url => Assets.cache.has(url));

export const CARD_BACK_URL = "/assets/graphics/cardback.webp";

/** A real task boundary; resolved promises alone do not let rendering/input run. */
export async function yieldTableWork(): Promise<void> {
  const scheduler = (globalThis as typeof globalThis & { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (scheduler?.yield) await scheduler.yield();
  else await new Promise<void>(resolve => setTimeout(resolve, 0));
}

/** A visible live table needs a render opportunity, not only another task. */
export async function yieldTableFrame(): Promise<void> {
  if (typeof document !== "undefined" && !document.hidden && typeof requestAnimationFrame === "function")
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  else await yieldTableWork();
}

export interface FaceRenderWork {
  /** Synchronous publication runs inside the same slice as composition. */
  onFace?: (face: OwnerCardFace, canvas: HTMLCanvasElement) => void;
  sliceMs?: number;
  framePaced?: boolean;
  lastFrameTime?: () => number;
}

/**
 * Compose each unique face once, wait for artwork, and copy pixels off an extract canvas.
 * The offscreen Canvas renderer avoids GPU readback/context churn when new opponents appear.
 * Texture sources in the shared asset cache are left alone.
 */
export async function renderFaceCanvases(faces: readonly OwnerCardFace[], textOutline: CardTextOutline = "off", textTexture: CardTextTexture = "Original", yieldBetweenFaces = false, outputWidth = FACE_TEXTURE_WIDTH, keepGoing: () => boolean = () => true, work?: FaceRenderWork): Promise<Map<string, HTMLCanvasElement>> {
  const unique: OwnerCardFace[] = [];
  const seen = new Set<string>();
  for (const face of faces) {
    if (seen.has(face.id)) continue;
    seen.add(face.id);
    unique.push(face);
  }
  const painted = new Map<string, HTMLCanvasElement>();
  if (typeof document !== "undefined" && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      /* System fonts still draw if the font set rejects. */
    }
  }

  if (!keepGoing()) return painted;
  artworkWarmup.ahead(unique, 0, keepGoing);
  let app: Application | null = null;
  try {
    app = new Application();
    await app.init({
      width: FACE_TEXTURE_WIDTH,
      height: FACE_TEXTURE_HEIGHT,
      antialias: true,
      backgroundAlpha: 0,
      resolution: 1,
      autoDensity: false,
      preference: "canvas",
    });
  } catch {
    app = null;
  }

  try {
    let sliceStarted = performance.now();
    for (const [index, face] of unique.entries()) {
      if (!keepGoing()) break;
      artworkWarmup.ahead(unique, index, keepGoing);
      const faceStarted = work?.framePaced ? performance.now() : sliceStarted;
      const canvas = await renderOne(app, face, textOutline, textTexture, outputWidth);
      painted.set(face.id, canvas);
      if (keepGoing()) work?.onFace?.(face, canvas);
      // Awaiting resolved promises alone stays in the same microtask batch.
      // Let input and the live scene run between expensive full-resolution faces.
      if (yieldBetweenFaces && index < unique.length - 1) {
        const now = performance.now(), budget = work?.sliceMs ?? 8;
        // Artwork I/O may already have let the scene render. Start charging
        // the slice again from that completed frame.
        sliceStarted = Math.max(sliceStarted, work?.framePaced ? work.lastFrameTime?.() ?? -Infinity : -Infinity);
        const elapsed = now - sliceStarted;
        // A face cannot be preempted mid-composition or upload. Leave space
        // for the next one using the cost of the last face in this frame.
        const nextFaceEstimate = work?.framePaced ? now - Math.max(faceStarted, sliceStarted) : 0;
        if (elapsed >= budget || elapsed + nextFaceEstimate > budget) {
          if (work?.framePaced) await yieldTableFrame(); else await yieldTableWork();
          sliceStarted = performance.now();
        }
      }
    }
  } finally {
    // Boolean true also releases Pixi global pools, which the live renderer still owns.
    app?.destroy({ removeView: true, releaseGlobalResources: false }, { children: true });
  }
  return painted;
}

export function fallbackFaceCanvas(
  name: string,
  width = FACE_TEXTURE_WIDTH,
  height = FACE_TEXTURE_HEIGHT,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.fillStyle = "#1c2430";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "#d7c39a";
  ctx.lineWidth = 10;
  ctx.strokeRect(18, 18, width - 36, height - 36);
  ctx.fillStyle = "#f4e7c5";
  ctx.font = "600 42px Georgia, serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  wrapLines(ctx, name.trim() || "Card", width / 2, height / 2, width - 96, 54);
  return canvas;
}

async function renderOne(app: Application | null, face: OwnerCardFace, textOutline: CardTextOutline, textTexture: CardTextTexture, width: number): Promise<HTMLCanvasElement> {
  const height=Math.round(width*CARD_FRAME_HEIGHT/CARD_FRAME_WIDTH);
  if (!app) return fallbackFaceCanvas(face.name,width,height);
  let root: Awaited<ReturnType<typeof composeCard>> | null = null;
  try {
    root = await composeCard(face, FACE_TEXTURE_WIDTH, undefined, { awaitArtwork: true, textOutline, textTexture });
    const extracted = app.renderer.extract.canvas(root);
    const copy = document.createElement("canvas");
    copy.width = width;
    copy.height = height;
    const ctx = copy.getContext("2d");
    if (!ctx) return fallbackFaceCanvas(face.name,width,height);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    ctx.drawImage(extracted as CanvasImageSource, 0, 0, width, height);
    return copy;
  } catch {
    return fallbackFaceCanvas(face.name,width,height);
  } finally {
    root?.destroy({ children: true });
  }
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
): void {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  const start = y - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((row, index) => ctx.fillText(row, x, start + index * lineHeight));
}
