import { describe, expect, it } from "vitest";
import { ABILITY_STACK, ART_WINDOW, TEXT_AREA, TYPE_BAR } from "@b5/card-catalog/face";
import { PAWN_OVERLAY_AREA, pawnOverlay } from "./pawn-overlay";
import { ownerFaceFromPublic } from "./public-card-face";
import type { PublicCard } from "@b5/rules-api";

describe("Pawn compromise treatment", () => {
  it("keeps the whole overlay inside the portrait and away from ability badges and text", () => {
    const area = PAWN_OVERLAY_AREA;
    expect(area.x).toBeGreaterThan(ABILITY_STACK.x + ABILITY_STACK.width);
    expect(area.x + area.width).toBeLessThanOrEqual(ART_WINDOW.x + ART_WINDOW.width);
    expect(area.y).toBeGreaterThanOrEqual(ART_WINDOW.y);
    expect(area.y + area.height).toBeLessThanOrEqual(ART_WINDOW.y + ART_WINDOW.height);
    expect(area.y + area.height).toBeLessThan(TYPE_BAR.y);
    expect(area.y + area.height).toBeLessThan(TEXT_AREA.y);
    const overlay = pawnOverlay(2);
    expect(overlay.eventMode).toBe("none");
    expect(overlay.children[1].mask).toBe(overlay.children[0]);
    overlay.destroy({ children: true });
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
