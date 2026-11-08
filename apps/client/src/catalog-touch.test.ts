import { describe, expect, it, vi } from "vitest";
import { CatalogScreen } from "./catalog-screen";
import { TouchGesture } from "./touch-gesture";
import { hitFilter } from "./filter-ui";

function fixture(canvasHeight = 800) {
  // Exercise real input routing without requiring WebGL, artwork or DOM text fields.
  const screen = Object.create(CatalogScreen.prototype) as CatalogScreen;
  const inspect = vi.fn(), scroll = vi.fn();
  Object.assign(screen, { active: true, inspector: null, touchGesture: new TouchGesture(), touchStart: null,
    filterHits: [], gridHits: [{ id: "card:a", x: 20, y: 110, w: 100, h: 150 }],
    results: [{ id: "a" }], app: { screen: { width: 390, height: 800 } }, gridScroll: 40,
    gridView: { resultsX: 16, resultsW: 358, gridTop: 100, gridH: 650 },
    openInspector: inspect, applyGridScroll: scroll });
  const canvas = { setPointerCapture: vi.fn(), getBoundingClientRect: () => ({ height: canvasHeight }) } as unknown as HTMLCanvasElement;
  const event = (x: number, y: number, id = 1, pointerType = "touch") => ({ pointerId: id, pointerType, clientX: x, clientY: y }) as PointerEvent;
  const down = (x = 40, y = 180, id = 1, type = "touch") => screen.handlePointerDown({ x, y }, event(x, y, id, type), canvas);
  const move = (x: number, y: number, id = 1) => screen.handlePointerMove({ x, y }, event(x, y, id));
  const up = (x = 40, y = 180, id = 1) => screen.handlePointerUp({ x, y }, event(x, y, id));
  return { screen, inspect, scroll, down, move, up };
}

describe("catalog touch routing", () => {
  it.each(["mouse", "touch"])("keeps Search clickable above a scrolled card with %s", pointerType => {
    const f = fixture();
    const search = vi.fn();
    Object.assign(f.screen, {
      runSearch: search,
      gridScroll: 80,
      gridHits: [{ id: "action:search", x: 20, y: 64, w: 100, h: 44 }],
      gridView: { resultsX: 16, resultsW: 358, gridTop: 120, viewportH: 600,
        cardW: 280, cardH: 400, cols: 1, gap: 10, rowH: 410, startIndex: 0, endIndex: 1 },
      drawScrollbarHits: () => ({
        trackHit: { x: 364, y: 144, w: 10, h: 600 },
        thumbHit: { x: 364, y: 144, w: 10, h: 40 },
      }),
    });
    Reflect.get(f.screen, "rebuildCardHits").call(f.screen);
    f.down(40, 85, 1, pointerType);
    if (pointerType === "touch") f.up(40, 85);
    expect(search).toHaveBeenCalledTimes(1);
    expect(f.inspect).not.toHaveBeenCalled();
    // Visible artwork remains inspectable, while masked artwork has no hit.
    const hits = Reflect.get(f.screen, "gridHits");
    expect(hitFilter(hits, 40, 130)).toBeNull();
    expect(hitFilter(hits, 40, 180)?.id).toBe("card:a");
    f.down(40, 180, 1, pointerType);
    if (pointerType === "touch") f.up(40, 180);
    expect(f.inspect).toHaveBeenCalledTimes(1);
  });

  it("scrolls an open phone filter sheet without selecting a checkbox or opening a card", () => {
    const f=fixture(); const render=vi.fn();
    Object.assign(f.screen,{filtersOpen:true,filterScroll:0,filterBounds:{x:0,y:72,w:390,h:650},render,
      filterHits:[{id:"set:types:Character",x:20,y:110,w:100,h:150}]});
    f.down(); f.move(40,130); f.up(40,130);
    expect(Reflect.get(f.screen,"filterScroll")).toBe(50); expect(render).toHaveBeenCalled();
    expect(f.scroll).not.toHaveBeenCalled(); expect(f.inspect).not.toHaveBeenCalled();
  });
  it("opens a touched card only on release, allowing small finger jitter", () => {
    const f = fixture(); f.down(); expect(f.inspect).not.toHaveBeenCalled();
    f.move(42, 183); f.up(42, 183); expect(f.inspect).toHaveBeenCalledExactlyOnceWith({ id: "a" });
  });
  it("scrolls when a swipe starts on artwork without opening the card", () => {
    const f = fixture(); f.down(); f.move(40, 130); f.up(40, 130);
    expect(f.scroll).toHaveBeenCalledWith(90); expect(f.inspect).not.toHaveBeenCalled();
  });
  it("does not turn a swipe back into a tap when the finger returns", () => {
    const f = fixture(); f.down(); f.move(40, 130); f.move(40, 180); f.up();
    expect(f.inspect).not.toHaveBeenCalled();
  });
  it("ignores a canceled gesture and permits the next tap", () => {
    const f = fixture(); f.down(); f.screen.cancelPointer(1); f.up();
    expect(f.inspect).not.toHaveBeenCalled(); f.down(); f.up(); expect(f.inspect).toHaveBeenCalledTimes(1);
  });
  it("suppresses both fingers until a multi-touch gesture ends", () => {
    const f = fixture(); f.down(); f.down(50, 190, 2); f.up(); f.move(50, 130, 2); f.up(50, 130, 2);
    expect(f.inspect).not.toHaveBeenCalled(); expect(f.scroll).not.toHaveBeenCalled();
    f.down(); f.up(); expect(f.inspect).toHaveBeenCalledTimes(1);
  });
  it("cancels a release outside the original card, even without a move event", () => {
    const f = fixture(); f.down(); f.up(200, 180); expect(f.inspect).not.toHaveBeenCalled();
  });
  it("preserves immediate desktop card selection", () => {
    const f = fixture(); f.down(40, 180, 1, "mouse"); expect(f.inspect).toHaveBeenCalledTimes(1);
  });
  it("preserves mouse grab scrolling and wheel scrolling", () => {
    const f = fixture(); f.down(200, 180, 1, "mouse"); f.screen.handlePointerMove({ x: 200, y: 130 });
    expect(f.scroll).toHaveBeenCalledWith(90); f.screen.handlePointerUp();
    const preventDefault = vi.fn(); f.screen.handleWheel({ x: 200, y: 180 }, { deltaY: 12, deltaMode: 0, preventDefault } as unknown as WheelEvent);
    expect(f.scroll).toHaveBeenLastCalledWith(52); expect(preventDefault).toHaveBeenCalled();
  });
  it("measures touch slop in CSS pixels while scaling scroll to canvas coordinates", () => {
    const f = fixture(400); f.down(); f.move(40, 173); expect(f.scroll).not.toHaveBeenCalled();
    f.move(40, 170); expect(f.scroll).toHaveBeenCalledWith(60);
  });
  it.each(["touch", "mouse"])("keeps %s range sliders continuous and stops them on cancellation", pointerType => {
    const f = fixture(); const apply = vi.fn();
    Object.assign(f.screen, { filterHits: [{ id: "range:influence:min", x: 20, y: 110, w: 100, h: 150 }],
      applyRangePointer: apply, render: vi.fn() });
    f.down(40, 180, 1, pointerType); expect(apply).toHaveBeenCalledTimes(1);
    f.screen.handlePointerMove({ x: 60, y: 180 }, { pointerType, pointerId: 1, clientX: 60, clientY: 180 } as PointerEvent);
    expect(apply).toHaveBeenCalledTimes(2);
    f.screen.cancelPointer(1); f.screen.handlePointerMove({ x: 70, y: 180 });
    expect(apply).toHaveBeenCalledTimes(2);
  });

});
