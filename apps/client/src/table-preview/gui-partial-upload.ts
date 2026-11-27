import type { InternalTexture, ThinEngine } from "@babylonjs/core";
import type { AdvancedDynamicTexture } from "@babylonjs/gui";

export interface UploadRegion { x: number; y: number; width: number; height: number }
interface InvalidRectangle { left: number; top: number; width: number; height: number }

/**
 * Antialiased edges of a fractional clip can touch the pixels around the
 * invalidated rectangle. No fullscreen control uses a canvas shadow, which
 * would be the only way to draw farther outside it.
 */
const EDGE_PADDING = 2;

/**
 * Texture pixels that may differ after the GUI redrew `invalid`: rounded
 * outward, padded and clamped. Null means everything (or nothing usable), so
 * the caller uploads the whole canvas.
 */
export function uploadRegion(invalid: InvalidRectangle | null, width: number, height: number): UploadRegion | null {
  if (!invalid || !(width > 0) || !(height > 0)) return null;
  if (![invalid.left, invalid.top, invalid.width, invalid.height].every(Number.isFinite)) return null;
  const x = Math.max(0, Math.floor(invalid.left) - EDGE_PADDING);
  const y = Math.max(0, Math.floor(invalid.top) - EDGE_PADDING);
  const right = Math.min(width, Math.ceil(invalid.left + invalid.width) + EDGE_PADDING);
  const bottom = Math.min(height, Math.ceil(invalid.top + invalid.height) + EDGE_PADDING);
  if (right <= x || bottom <= y) return null;
  if (x === 0 && y === 0 && right === width && bottom === height) return null;
  return { x, y, width: right - x, height: bottom - y };
}

/** Smallest region covering both; null (everything) absorbs the other. */
export function unionRegion(a: UploadRegion | null, b: UploadRegion | null): UploadRegion | null {
  if (!a || !b) return null;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

/** Canvas rows count from the top; a flipped texture stores them from the bottom. */
export function destinationRow(region: UploadRegion, textureHeight: number, flipY: boolean): number {
  return flipY ? textureHeight - region.y - region.height : region.y;
}

export interface GuiUploadStats {
  full: number;
  partial: number;
  /** Compare the texture as uploaded so far with a full upload of the same canvas. */
  verify(): { changedChannels: number; maximumDifference: number } | null;
}

interface Uploaded { texture: InternalTexture; resource: unknown; width: number; height: number; flipY: boolean; premultiplied: boolean }

/**
 * Babylon redraws only the invalidated rectangle of a GUI canvas but then
 * uploads the whole canvas. A pulsing button therefore re-sent the entire
 * fullscreen texture every frame. Upload just the redrawn rectangle when the
 * GPU texture already holds the rest; every other case keeps Babylon's upload.
 */
export function installPartialGuiUpload(ui: AdvancedDynamicTexture, engine: ThinEngine): GuiUploadStats {
  const host = ui as unknown as { _invalidatedRectangle: InvalidRectangle | null };
  const fullUpdate = ui.update.bind(ui);
  let rendered = false;
  let pending: UploadRegion | null = null;
  let uploaded: Uploaded | null = null;
  let lastArguments: Parameters<AdvancedDynamicTexture["update"]> = [];

  ui.onEndRenderObservable.add(() => {
    // Still set here; Babylon clears it right after this notification.
    const size = ui.getSize();
    const region = uploadRegion(host._invalidatedRectangle, size.width, size.height);
    pending = rendered ? unionRegion(pending, region) : region;
    rendered = true;
  });

  // A whole small canvas is uploaded, so the flip and alpha handling are the
  // same well-defined ones the full upload uses. (The WebGL 2 skip-pixels form
  // put the rectangle in the wrong rows when flipping.)
  let scratch: HTMLCanvasElement | null = null;
  const copyRegion = (source: CanvasImageSource, region: UploadRegion): HTMLCanvasElement | null => {
    if (typeof document === "undefined") return null;
    scratch ??= document.createElement("canvas");
    if (scratch.width !== region.width || scratch.height !== region.height) { scratch.width = region.width; scratch.height = region.height; }
    const context = scratch.getContext("2d");
    if (!context) return null;
    // Replace, never blend: the copy must hold exactly the source pixels.
    context.globalCompositeOperation = "copy";
    context.drawImage(source, region.x, region.y, region.width, region.height, 0, 0, region.width, region.height);
    return scratch;
  };

  const resourceOf = (texture: InternalTexture) => texture._hardwareTexture?.underlyingResource ?? null;

  const stats: GuiUploadStats = {
    full: 0,
    partial: 0,
    verify() {
      const texture = ui.getInternalTexture();
      const gl = engine._gl;
      if (!texture || !gl || !uploaded) return null;
      const size = ui.getSize();
      const read = () => {
        const pixels = new Uint8Array(size.width * size.height * 4);
        const framebuffer = gl.createFramebuffer();
        const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, resourceOf(texture) as WebGLTexture, 0);
        gl.readPixels(0, 0, size.width, size.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        gl.bindFramebuffer(gl.FRAMEBUFFER, previous);
        gl.deleteFramebuffer(framebuffer);
        return pixels;
      };
      const candidate = read();
      fullUpdate(...lastArguments);
      const reference = read();
      let changedChannels = 0, maximumDifference = 0;
      for (let i = 0; i < reference.length; i++) {
        const difference = Math.abs(reference[i] - candidate[i]);
        if (difference) changedChannels++;
        if (difference > maximumDifference) maximumDifference = difference;
      }
      return { changedChannels, maximumDifference };
    },
  };

  ui.update = (invertY, premulAlpha, allowGPUOptimization) => {
    const region = rendered ? pending : null;
    rendered = false;
    pending = null;
    lastArguments = [invertY, premulAlpha, allowGPUOptimization];
    const texture = ui.getInternalTexture();
    const gl = engine._gl;
    const size = ui.getSize();
    const flipY = invertY === undefined ? Boolean(texture?.invertY) : invertY;
    const premultiplied = Boolean(premulAlpha);
    const source = ui.getContext().canvas as unknown as CanvasImageSource | undefined;
    const copy = region && source ? copyRegion(source, region) : null;
    if (region && copy && texture && gl && !texture.generateMipMaps
      && uploaded && uploaded.texture === texture && uploaded.resource === resourceOf(texture)
      && uploaded.width === size.width && uploaded.height === size.height
      && uploaded.flipY === flipY && uploaded.premultiplied === premultiplied) {
      const wasBound = engine._bindTextureDirectly(gl.TEXTURE_2D, texture, true);
      engine._unpackFlipY(flipY);
      if (premultiplied) gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, region.x, destinationRow(region, size.height, flipY),
        engine._getInternalFormat(texture.format), engine._getWebGLTextureType(texture.type), copy);
      if (premultiplied) gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
      if (!wasBound) engine._bindTextureDirectly(gl.TEXTURE_2D, null);
      stats.partial++;
      return;
    }
    fullUpdate(invertY, premulAlpha, allowGPUOptimization);
    stats.full++;
    const current = ui.getInternalTexture();
    uploaded = current ? { texture: current, resource: resourceOf(current), width: size.width, height: size.height, flipY, premultiplied } : null;
  };
  return stats;
}
