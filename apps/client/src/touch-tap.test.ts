import { afterEach, describe, expect, it, vi } from "vitest";
import { bindTouchTaps } from "./touch-tap";
import { TutorialPanel } from "./tutorial-panel";

class Canvas extends EventTarget {
  style = {};
  captured = new Set<number>();
  setPointerCapture(id: number) { this.captured.add(id); }
  hasPointerCapture(id: number) { return this.captured.has(id); }
  releasePointerCapture(id: number) { this.captured.delete(id); }
  setAttribute() {}
  getBoundingClientRect() { return { left: 100, top: 50 }; }
}
const send = (canvas: Canvas, type: string, x = 110, y = 60, id = 1, pointerType = "touch") =>
  canvas.dispatchEvent(Object.assign(new Event(type), { pointerId: id, clientX: x, clientY: y, pointerType }));
function fixture() {
  const canvas = new Canvas();
  let target: string | null = "version:1:action", enabled = true;
  const activate = vi.fn(), scroll = vi.fn(), desktop = vi.fn();
  const binding = bindTouchTaps(canvas as unknown as HTMLCanvasElement, { enabled: () => enabled, target: () => target, activate, scroll });
  canvas.addEventListener("pointerdown", desktop);
  return { canvas, activate, scroll, desktop, binding, target: (value: string | null) => { target = value; }, enabled: (value: boolean) => { enabled = value; } };
}

describe("touch-only canvas tap binding", () => {
  it("activates once on release and isolates the underlying down handler", () => {
    const f = fixture(); send(f.canvas, "pointerdown"); expect(f.activate).not.toHaveBeenCalled(); expect(f.desktop).not.toHaveBeenCalled();
    send(f.canvas, "pointerup"); send(f.canvas, "pointerup"); expect(f.activate).toHaveBeenCalledTimes(1); expect(f.canvas.captured.size).toBe(0);
  });
  it.each(["mouse", "pen"])("preserves %s down behavior", type => {
    const f = fixture(); send(f.canvas, "pointerdown", 110, 60, 1, type);
    expect(f.desktop).toHaveBeenCalledTimes(1); expect(f.canvas.captured.size).toBe(0); expect(f.activate).not.toHaveBeenCalled();
  });
  it("suppresses a swipe even when it returns to its starting point", () => {
    const f = fixture(); send(f.canvas, "pointerdown"); send(f.canvas, "pointermove", 110, 30); send(f.canvas, "pointerup");
    expect(f.scroll).toHaveBeenCalledWith(30, expect.anything()); expect(f.activate).not.toHaveBeenCalled();
  });
  it.each(["pointercancel", "lostpointercapture"])("cancels on %s", type => {
    const f = fixture(); send(f.canvas, "pointerdown"); send(f.canvas, type); send(f.canvas, "pointerup"); expect(f.activate).not.toHaveBeenCalled();
  });
  it.each([null, "version:2:action", "version:1:other"])("rejects stale or different release target %s", target => {
    const f = fixture(); send(f.canvas, "pointerdown"); f.target(target); send(f.canvas, "pointerup"); expect(f.activate).not.toHaveBeenCalled();
  });
  it("cancels when a modal disables the interaction", () => {
    const f = fixture(); send(f.canvas, "pointerdown"); f.enabled(false); send(f.canvas, "pointerup"); expect(f.activate).not.toHaveBeenCalled();
  });
  it("blocks multi-touch, then recovers for a fresh tap", () => {
    const f = fixture(); send(f.canvas, "pointerdown"); send(f.canvas, "pointerdown", 112, 60, 2);
    send(f.canvas, "pointerup"); send(f.canvas, "pointerup", 112, 60, 2); expect(f.activate).not.toHaveBeenCalled();
    send(f.canvas, "pointerdown"); send(f.canvas, "pointerup"); expect(f.activate).toHaveBeenCalledTimes(1);
  });
  it("cancels both fingers when the second starts over an exempt native control", () => {
    const f = fixture(); send(f.canvas, "pointerdown"); f.enabled(false);
    send(f.canvas, "pointerdown", 112, 60, 2); f.enabled(true);
    send(f.canvas, "pointerup"); send(f.canvas, "pointerup", 112, 60, 2);
    expect(f.activate).not.toHaveBeenCalled();
  });
  it("cancels pending input on resize and releases captures on disposal", () => {
    const f = fixture(); send(f.canvas, "pointerdown"); f.binding.cancel(); send(f.canvas, "pointerup"); expect(f.activate).not.toHaveBeenCalled();
    send(f.canvas, "pointerdown"); f.binding.dispose(); expect(f.canvas.captured.size).toBe(0);
    send(f.canvas, "pointerdown"); expect(f.desktop).toHaveBeenCalledTimes(1);
  });
});

afterEach(() => vi.unstubAllGlobals());
it("scrolls the tutorial with a finger and preserves mouse and wheel controls", () => {
  const canvas = new Canvas(); vi.stubGlobal("document", { createElement: () => canvas, body: { append() {} } });
  const panel = new TutorialPanel({ advance() {}, inspect() {}, rulebook(){},exit() {} });
  const perform = vi.fn(), draw = vi.fn();
  Object.assign(panel, { view: { revision: 1 }, controls: [{ id: "advance", x: 0, y: 0, w: 80, h: 40 }], perform, draw, maxScroll: 100 });
  send(canvas, "pointerdown"); expect(perform).not.toHaveBeenCalled(); send(canvas, "pointerup"); expect(perform).toHaveBeenCalledExactlyOnceWith("advance");
  perform.mockClear(); send(canvas, "pointerdown"); send(canvas, "pointermove", 110, 20); send(canvas, "pointerup", 110, 20);
  expect(Reflect.get(panel, "scroll")).toBe(40); expect(perform).not.toHaveBeenCalled();
  send(canvas, "pointerdown", 110, 60, 1, "mouse"); expect(perform).toHaveBeenCalledWith("advance");
  canvas.dispatchEvent(Object.assign(new Event("wheel", { cancelable: true }), { deltaY: 15 }));
  expect(Reflect.get(panel, "scroll")).toBe(55); expect(draw).toHaveBeenCalled();
  Reflect.set(panel, "previousRevision", 1);
  panel.show(Reflect.get(panel, "view"), false, false);
  expect(Reflect.get(panel, "scroll")).toBe(55);
});
