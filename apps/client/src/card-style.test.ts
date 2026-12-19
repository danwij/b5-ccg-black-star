import { describe, expect, it } from "vitest";
import { CARD_STYLES, cardSkin, frameTone, getCardStyle, nextCardStyle, setCardStyle } from "./card-style";

describe("card style", () => {
  it("defaults to the printed card and cycles through every style", () => {
    expect(getCardStyle()).toBe("Original");
    expect(CARD_STYLES.map((_, steps) => { let style = getCardStyle(); for (let i = 0; i <= steps; i++) style = nextCardStyle(style); return style; })).toEqual(["Console", "Steel", "Original"]);
    setCardStyle("Steel");
    expect(getCardStyle()).toBe("Steel");
    setCardStyle("Original");
  });

  it("leaves the printed card alone and repaints the others in their race or type colour", () => {
    expect(cardSkin("Original", "narn.jpg")).toBeNull();
    expect(frameTone("narn.jpg")).not.toBe(frameTone("minbari.jpg"));
    for (const style of ["Console", "Steel"] as const) {
      const skin = cardSkin(style, "narn.jpg")!, plate = skin.plate(768, 1100, 2);
      expect(plate.width).toBeGreaterThan(700);
      expect(skin.body.fontFamily).toBe(skin.name.fontFamily);
      plate.destroy();
    }
    expect(cardSkin("Console", "narn.jpg")!.type.fill).toBe(frameTone("narn.jpg"));
  });
});
