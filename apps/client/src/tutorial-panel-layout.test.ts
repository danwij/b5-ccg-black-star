import { describe, expect, it } from "vitest";
import { placeTutorialPanel, rectanglesOverlap, type PanelRect } from "./tutorial-panel-layout";

const viewport = { w: 1280, h: 720 };
const preferred = { w: 490, h: 310, minimumHeight: 250 };
function avoids(rect: PanelRect | null, cards: PanelRect[], size = viewport) {
  expect(rect).not.toBeNull();
  expect(rect!.x).toBeGreaterThanOrEqual(12);
  expect(rect!.y).toBeGreaterThanOrEqual(12);
  expect(rect!.x + rect!.w).toBeLessThanOrEqual(size.w - 12);
  expect(rect!.y + rect!.h).toBeLessThanOrEqual(size.h - 12);
  for (const card of cards) expect(rectanglesOverlap(rect!, card)).toBe(false);
}

describe("tutorial window placement", () => {
  it("moves into the center when that space is clear", () => {
    const result = placeTutorialPanel(viewport, preferred, { cards: [] });
    expect(result).toEqual({ x: 395, y: 205, w: 490, h: 310, compact: false });
  });
  it("stays horizontally centered above a card that blocks the middle", () => {
    const cards = [{ x: 592, y: 410, w: 96, h: 138 }];
    const result = placeTutorialPanel(viewport, preferred, { cards });
    avoids(result, cards);
    expect(result!.x).toBe(395);
    expect(result!.y + result!.h).toBeLessThanOrEqual(398);
  });
  it("also keeps table controls accessible when there is room", () => {
    const controls = [{ x: 0, y: 0, w: 280, h: 720 }];
    const result = placeTutorialPanel(viewport, preferred, { cards: [], controls });
    expect(rectanglesOverlap(result!, controls[0])).toBe(false);
  });
  it("repositions around cards moving across the center, including enlarged hover previews", () => {
    for (let x = 350; x < 950; x += 80) {
      const cards = [{ x, y: 300, w: 180, h: 220 }, { x: 550, y: 590, w: 400, h: 130 }];
      avoids(placeTutorialPanel(viewport, preferred, { cards }), cards);
    }
  });
  it("uses a shorter scrollable window between card rows on a phone", () => {
    const size = { w: 390, h: 844 };
    const cards = [{ x: 0, y: 16, w: 390, h: 180 }, { x: 0, y: 500, w: 390, h: 344 }];
    const result = placeTutorialPanel(size, { w: 366, h: 363, minimumHeight: 270 }, { cards });
    avoids(result, cards, size);
    expect(result!.h).toBe(270);
    expect(result!.compact).toBe(false);
  });
  it("uses a compact strip when a full window would cover cards", () => {
    const size = { w: 390, h: 844 }, cards = [{ x: 0, y: 100, w: 390, h: 744 }];
    const result = placeTutorialPanel(size, { w: 366, h: 363, minimumHeight: 270 }, { cards });
    avoids(result, cards, size);
    expect(result!.compact).toBe(true);
  });
  it("keeps a readable guide beside the populated opponent table", () => {
    const size = { w: 844, h: 390 };
    const cards = [{ x: 280, y: 0, w: 564, h: 390 }];
    const result = placeTutorialPanel(size, preferred, { cards });
    avoids(result, cards, size);
    expect(result!.compact).toBe(false);
    expect(result!.w).toBe(256);
    expect(result!.h).toBe(366);
  });
  it("never chooses a card-covered position when there is no free space", () => {
    expect(placeTutorialPanel(viewport, preferred, { cards: [{ x: 0, y: 0, w: 1280, h: 720 }] })).toBeNull();
  });
});

it("keeps phone status and navigation reserved while placing the tutorial", () => {
  const reserved=[{x:0,y:0,w:390,h:88},{x:0,y:792,w:390,h:52}];
  const placement=placeTutorialPanel({w:390,h:844},{w:366,h:340,minimumHeight:260},{cards:[{x:90,y:440,w:220,h:100}],reserved});
  expect(placement).not.toBeNull();
  for (const region of reserved) expect(rectanglesOverlap(placement!,region)).toBe(false);
});
