import { describe, expect, it } from "vitest";
import { CARD_STYLES, cardSkin, frameTone, getCardStyle, nextCardStyle, setCardStyle } from "./card-style";

describe("card style", () => {
  it("defaults to the printed card and cycles through every style", () => {
    expect(getCardStyle()).toBe("Original");
    expect(CARD_STYLES.map((_, steps) => { let style = getCardStyle(); for (let i = 0; i <= steps; i++) style = nextCardStyle(style); return style; })).toEqual(["Console", "Steel", "Showcase", "Original"]);
    setCardStyle("Steel");
    expect(getCardStyle()).toBe("Steel");
    setCardStyle("Original");
  });

  it("leaves the printed card alone and repaints the others in their race or type colour", () => {
    expect(cardSkin("Original", "narn.jpg")).toBeNull();
    expect(frameTone("narn.jpg")).not.toBe(frameTone("minbari.jpg"));
    for (const style of ["Console", "Steel", "Showcase"] as const) {
      const skin = cardSkin(style, "narn.jpg")!, plate = skin.plate(768, 1100, 2);
      expect(plate.width).toBeGreaterThan(700);
      expect(skin.body.fontFamily).toBe(skin.name.fontFamily);
      plate.destroy();
    }
    // The type line is dark text on a solid band of the frame's colour, in every repaint.
    for (const style of ["Console", "Steel", "Showcase"] as const) expect(cardSkin(style, "narn.jpg")!.type.fill).toBe(0x0b0f15);
  });

  it("lets only the showcase style move the picture: across the card's full width, down to the type line", () => {
    expect(cardSkin("Console", "narn.jpg")!.art).toBeUndefined();
    expect(cardSkin("Steel", "narn.jpg")!.art).toBeUndefined();
    const skin = cardSkin("Showcase", "narn.jpg")!;
    expect(skin.art).toEqual({ x: 0, y: 0, width: 356, height: 258 });
    const overlay = skin.overlay!(356, 510, 1);
    expect(overlay.width).toBeGreaterThan(350);
    overlay.destroy();
  });
});
