import { afterEach, expect, it, vi } from "vitest";
import { MoveSubtitles } from "./move-subtitles";

afterEach(() => vi.unstubAllGlobals());

it("hides subtitle input during inspection and restores the paused cue on close", () => {
  const listeners = new Map<string, (event: any) => void>();
  const nodes: any[] = [];
  const context = new Proxy({}, { get: (_, key) => key === "measureText" ? (text: string) => ({ width: text.length * 10 }) : () => {}, set: () => true });
  vi.stubGlobal("document", {
    createElement: () => ({ style: {}, hidden: false, setAttribute() {}, append() {}, replaceChildren() {},
      addEventListener() {}, getContext: () => context }),
    body: { append: (...elements: any[]) => nodes.push(...elements) },
  });
  vi.stubGlobal("window", { innerWidth: 1000, devicePixelRatio: 1,
    addEventListener: (type: string, callback: (event: any) => void) => listeners.set(type, callback) });
  const pause = vi.fn(), next = vi.fn();
  const subtitles = new MoveSubtitles([], pause, next, vi.fn());
  subtitles.show({ summary: "An opponent acts", actor: "Opponent", cards: [] });
  const key = (key: string) => listeners.get("keydown")!({ key, preventDefault() {}, target: { tagName: "CANVAS" } });
  key("p"); expect(pause).toHaveBeenCalledOnce();
  subtitles.setObscured(true);
  expect(nodes[0].style.display).toBe("none"); expect(nodes[1].hidden).toBe(true);
  key("n"); key("p"); listeners.get("resize")!({});
  expect(next).not.toHaveBeenCalled(); expect(pause).toHaveBeenCalledOnce();
  expect(nodes[0].style.display).toBe("none");
  subtitles.setObscured(false);
  expect(nodes[0].style.display).toBe("block"); expect(nodes[1].hidden).toBe(false);
  expect(pause).toHaveBeenCalledOnce();
  key("n"); expect(next).toHaveBeenCalledOnce();
  subtitles.show(null); subtitles.setObscured(false);
  expect(nodes[0].style.display).toBe("none"); expect(nodes[1].hidden).toBe(true);
});
