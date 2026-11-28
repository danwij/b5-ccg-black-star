import { Assets, Graphics, Sprite } from "pixi.js";

/** A transparent seat icon, or the vacant tile while its identity is unavailable. */
export async function loadAmbassadorPortrait(url: string | null, size: number): Promise<Sprite | Graphics> {
  if (url) {
    try {
      const portrait = new Sprite(await Assets.load(url));
      portrait.width = portrait.height = size;
      return portrait;
    } catch {
      // Keep the seat visible if its portrait could not be loaded.
    }
  }
  return new Graphics().roundRect(2, 2, size - 4, size - 4, 4).fill(0x3d5c49);
}
