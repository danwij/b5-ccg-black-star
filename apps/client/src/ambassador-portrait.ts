import { ambassadorCrop } from "./ambassador-crop";
import { Assets, Container, Graphics, Sprite } from "pixi.js";
import { type OwnerCardFace } from "@b5/card-catalog/face";
import type { SeatObservation } from "@b5/rules-api";
import { cardImageUrl } from "./card-assets";

/** Resolve catalog face for a seat's ambassador (for icons / chat). */
export function ambassadorFaceForSeat(
  observation: SeatObservation,
  seatId: string,
  catalog: readonly OwnerCardFace[],
): OwnerCardFace | null {
  const faction = observation.factions.find((entry) => entry.seatId === seatId);
  if (!faction?.ambassadorViewRef) return null;
  const card = observation.cards.find((entry) => entry.viewRef === faction.ambassadorViewRef);
  if (!card?.definitionId) return null;
  return catalog.find((entry) => entry.id === card.definitionId) ?? null;
}

/** Small cropped ambassador portrait for seat chrome / chat rows. */
export async function loadAmbassadorPortrait(
  face: OwnerCardFace | null,
  size: number,
  onReady?: () => void,
): Promise<Container> {
  const root = new Container();
  const frame = new Graphics();
  frame.roundRect(0, 0, size, size, 6).fill(0x1a2420);
  root.addChild(frame);

  const url = face ? cardImageUrl(face) : null;
  if (!url) {
    const placeholder = new Graphics();
    placeholder.roundRect(2, 2, size - 4, size - 4, 4).fill(0x3d5c49);
    root.addChild(placeholder);
    return root;
  }

  try {
    const texture = await Assets.load(url);
    const art = new Sprite(texture);
    const crop = ambassadorCrop(texture.width, texture.height, face?.imageFile);
    const scale = size / crop.size;
    art.width = texture.width * scale;
    art.height = texture.height * scale;
    art.x = -crop.x * scale;
    art.y = -crop.y * scale;
    const mask = new Graphics();
    mask.roundRect(2, 2, size - 4, size - 4, 4).fill(0xffffff);
    root.addChild(mask);
    art.mask = mask;
    root.addChild(art);
    onReady?.();
  } catch {
    const placeholder = new Graphics();
    placeholder.roundRect(2, 2, size - 4, size - 4, 4).fill(0x3d5c49);
    root.addChild(placeholder);
  }
  return root;
}
