import { expect, it, vi } from "vitest";
import { Sprite, Text, Texture } from "pixi.js";
import { CARD_FRAME_HEIGHT, COST_ANCHOR, MARK_ANCHOR } from "@b5/card-catalog/face";
import { cardMarks } from "./card-marks";
import { cardMarkRow } from "./card-mark-row";

vi.mock("pixi.js", async original => {
  const pixi = await original<typeof import("pixi.js")>();
  return { ...pixi, Text: class extends pixi.Container {
    text: string;
    anchor: { set: (x: number, y?: number) => void };
    constructor({ text, style }: { text: string; style: { fontSize: number } }) {
      super();
      this.text = text;
      const width = text.length * style.fontSize * 0.65;
      const glyphs = new pixi.Graphics().rect(0, 0, width, style.fontSize).fill(0xffffff);
      this.addChild(glyphs);
      this.anchor = { set: (x, y = x) => glyphs.position.set(-width * x, -style.fontSize * y) };
    }
  } };
});

it("fits all mark types and a large Chaos count before the cost seal and above copyright", () => {
  const scale = 768 / 356;
  const marks = cardMarks({ conspiracy: 2, destiny: 15, doom: 9999, strife: 33, shadow: 8, vorlon: 50 });
  const row = cardMarkRow(marks, marks.map(() => new Sprite(Texture.WHITE)), 123, scale);
  try {
    const badges = row.children.flatMap(child => child.children.filter(node => node instanceof Text));
    expect(badges.map(node => node.text)).toEqual(["×2", "×15", "×9999", "×33", "×8", "×50", "×123"]);
    expect(row.children.filter(node => node instanceof Sprite)).toHaveLength(6);
    expect(row.children.filter(node => node.label === "chaos-token")).toHaveLength(1);
    const bounds = row.getLocalBounds();
    expect(bounds.minX).toBeGreaterThanOrEqual(MARK_ANCHOR.x * scale);
    expect(bounds.maxX).toBeLessThan((COST_ANCHOR.x - 16) * scale);
    expect(row.y + bounds.maxY).toBeLessThan((CARD_FRAME_HEIGHT - 10) * scale);
  } finally {
    row.destroy({ children: true });
  }
});

it("keeps a single mark as a plain icon", () => {
  const icon = new Sprite(Texture.WHITE);
  const row = cardMarkRow(cardMarks({ conspiracy: 1, doom: 0 }), [icon], undefined, 1);
  expect(row.children).toEqual([icon]);
  expect(icon.label).toBe("Conspiracy mark ×1");
  expect(row.y).toBe(0); // only a row long enough to reach the copyright line rises
  row.destroy({ children: true });
});
