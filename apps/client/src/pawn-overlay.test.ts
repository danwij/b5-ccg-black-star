import { describe, expect, it } from "vitest";
import { CARD_FRAME_HEIGHT, CARD_FRAME_WIDTH, TEXT_AREA, TYPE_BAR } from "@b5/card-catalog/face";
import { PAWN_OVERLAY_AREA, pawnOverlay, pawnTexturePixels } from "./pawn-overlay";
import { ownerFaceFromPublic } from "./public-card-face";
import type { PublicCard } from "@b5/rules-api";

describe("Pawn compromise treatment", () => {
  it("covers the entire card at table and inspection scales without intercepting input", () => {
    expect(PAWN_OVERLAY_AREA).toEqual({ x: 0, y: 0, width: CARD_FRAME_WIDTH, height: CARD_FRAME_HEIGHT });
    for (const scale of [0.25, 1, 2]) {
      const overlay = pawnOverlay(scale);
      expect(overlay.eventMode).toBe("none");
      expect(overlay.x).toBe(0);
      expect(overlay.y).toBe(0);
      expect(overlay.width).toBe(CARD_FRAME_WIDTH * scale);
      expect(overlay.height).toBe(CARD_FRAME_HEIGHT * scale);
      overlay.destroy({ children: true });
    }
  });

  it("leaves the name, type line, rules and flavour backgrounds completely clear", () => {
    const pixels = pawnTexturePixels();
    const textRegions = [
      { x: 18, y: 4, width: CARD_FRAME_WIDTH - 36, bottom: 53 },
      { x: 0, y: TYPE_BAR.y, width: CARD_FRAME_WIDTH, bottom: TYPE_BAR.y + TYPE_BAR.height },
      { x: TEXT_AREA.x, y: TEXT_AREA.y, width: TEXT_AREA.width, bottom: TEXT_AREA.bottom },
    ];
    for (const region of textRegions) {
      let maxAlpha = 0;
      for (let y = region.y; y < region.bottom; y++) {
        for (let x = region.x; x < region.x + region.width; x++) {
          maxAlpha = Math.max(maxAlpha, pixels[(y * CARD_FRAME_WIDTH + x) * 4 + 3]);
        }
      }
      expect(maxAlpha).toBe(0);
    }
  });

  it("keeps repeatable fibres across the artwork and exposed frame", () => {
    const pixels = pawnTexturePixels();
    expect(pixels).toEqual(pawnTexturePixels());
    expect(pixels.length).toBe(CARD_FRAME_WIDTH * CARD_FRAME_HEIGHT * 4);
    for (const startY of [0, 60, 310, CARD_FRAME_HEIGHT - 12]) {
      const alphas = new Set<number>();
      for (let y = startY; y < startY + 12; y++) {
        for (let x = 0; x < CARD_FRAME_WIDTH; x++) alphas.add(pixels[(y * CARD_FRAME_WIDTH + x) * 4 + 3]);
      }
      expect(Math.min(...alphas)).toBe(0);
      expect(Math.max(...alphas)).toBeGreaterThan(60);
    }
  });

  it("uses only visible character Pawn counters and clears when the counter disappears", () => {
    const card: PublicCard = { viewRef: "pawn-host", ownerSeat: "you", controllerSeat: "you", zone: "support",
      rotated: false, neutralized: false, normalDamage: 0, severeDamage: 0,
      primaryType: "character", marks: {}, effectCounters: { pawn: 2 }, hidden: false };
    expect(ownerFaceFromPublic(card).pawnTokens).toBe(2);
    const changes: Partial<PublicCard>[] = [{ hidden: true }, { primaryType: "agenda" }, { effectCounters: { pawn: 0 } }, { effectCounters: {} }];
    for (const changed of changes) {
      expect(ownerFaceFromPublic({ ...card, ...changed }).pawnTokens).toBeUndefined();
    }
  });
});
