import { describe, expect, it } from "vitest";
import { fitCardTextSizes, formatCardPlainText, measureCardTextHeight, wrapLineCount } from "./card-text-fit";

describe("card text fit", () => {
  it("wraps long paragraphs into multiple lines", () => {
    expect(wrapLineCount("one two three four five six", 40, 12)).toBeGreaterThan(1);
  });

  it("shrinks fonts until dense text fits the text area", () => {
    const blocks = {
      boldText: "Minbari Starting Ambassador. Religious Caste. Grey Council Member.",
      rulesText:
        "Rotate an Inner Circle character and determine the influence cost to promote an eligible supporting character you control. Apply half of that influence immediately. On the following turn, apply the remaining half as an action to promote the character, if he is still eligible.",
      flavorText: '"So many faces I haven\'t seen in so long. It brings back a lot of memories." - Delenn',
    };
    const textArea = { width: 300, height: 164 };
    const fitted = fitCardTextSizes(blocks, textArea.width, textArea.height);
    expect(fitted.totalHeight).toBeLessThanOrEqual(textArea.height + 1);
    expect(fitted.fits).toBe(true);
    expect(fitted.bodyFontSize).toBeLessThanOrEqual(16);
  });

  it("grows short text when the text area has spare room", () => {
    const fitted = fitCardTextSizes(
      { boldText: "Starting Ambassador.", rulesText: "Promote a character.", flavorText: "" },
      300,
      164,
    );
    expect(fitted.fits).toBe(true);
    expect(fitted.bodyFontSize).toBeGreaterThan(12);
    expect(fitted.totalHeight).toBeLessThanOrEqual(164 + 1);
  });

  it("reports when even the minimum size overflows", () => {
    const blocks = {
      boldText: "A ".repeat(80),
      rulesText: "B ".repeat(200),
      flavorText: "C ".repeat(80),
    };
    const fitted = fitCardTextSizes(blocks, 300, 40, 12, 11, 7, 6.5);
    expect(fitted.fits).toBe(false);
    expect(fitted.bodyFontSize).toBe(7);
  });

  it("formats plain text for the inspector bridge", () => {
    expect(
      formatCardPlainText({
        name: "Delenn",
        typeLine: "Minbari Character",
        boldText: "Starting Ambassador.",
        rulesText: "Promote effect.",
        flavorText: "Quote.",
      }),
    ).toContain("Promote effect.");
  });

  it("measures empty blocks as zero height", () => {
    expect(measureCardTextHeight({ boldText: "", rulesText: "", flavorText: "" }, 300, 12, 11, 8)).toBe(0);
  });
});
