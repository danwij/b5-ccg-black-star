import { afterEach, expect, it, vi } from "vitest";
import { MatchResultOverlay } from "./match-result-overlay";

afterEach(() => vi.unstubAllGlobals());

function setup(width = 1000, height = 700) {
  const windowListeners = new Map<string, (event: any) => void>();
  const context = new Proxy({}, { get: (_, key) => key === "measureText" ? (text: string) => ({ width: text.length * 10 }) : () => {}, set: () => true });
  let active: Element;
  class Element {
    style: Record<string, string> = {}; hidden = false; inert = false; isConnected = true;
    children: Element[] = []; attributes = new Map<string, string>(); listeners = new Map<string, (event: any) => void>();
    onclick?: () => void; textContent = ""; id = "";
    append(...elements: Element[]) { this.children.push(...elements); }
    setAttribute(name: string, value: string) { this.attributes.set(name, value); }
    addEventListener(name: string, callback: (event: any) => void) { this.listeners.set(name, callback); }
    getContext() { return context; }
    getBoundingClientRect() { return { left: 0, top: 0 }; }
    focus() { active = this; this.listeners.get("focus")?.({}); }
    click() { this.onclick?.(); }
  }
  const body = new Element(), board = new Element(); body.append(board); active = board;
  vi.stubGlobal("HTMLElement", Element);
  vi.stubGlobal("document", { body, get activeElement() { return active; }, createElement: () => new Element() });
  vi.stubGlobal("window", { innerWidth: width, innerHeight: height, devicePixelRatio: 2,
    addEventListener: (name: string, callback: (event: any) => void) => windowListeners.set(name, callback) });
  const view = vi.fn(), home = vi.fn(), overlay = new MatchResultOverlay(view, home);
  const [, canvas, bridge] = body.children;
  const key = (key: string) => windowListeners.get("keydown")!({ key, preventDefault() {}, stopImmediatePropagation() {} });
  return { overlay, canvas, bridge, board, view, home, key, focused: () => active };
}
const result = { key: "win", title: "You won!", detail: "Commander Sinclair is the winner.", announcement: "You won! Commander Sinclair is the winner." };

it("blocks the underlying table and traps focus until the result is acknowledged", () => {
  const ui = setup(); ui.overlay.show(result);
  expect(ui.canvas.style.display).toBe("block"); expect(ui.board.inert).toBe(true);
  expect(ui.bridge.attributes.get("role")).toBe("alertdialog");
  expect(ui.focused().textContent).toBe("View final table");
  ui.key("Tab"); expect(ui.focused().textContent).toBe("Return home");
  ui.key("Tab"); expect(ui.focused().textContent).toBe("View final table");
  ui.key("Escape"); expect(ui.view).toHaveBeenCalledOnce(); expect(ui.board.inert).toBe(false);
  expect(ui.canvas.style.display).toBe("none");
  ui.overlay.show(result); expect(ui.canvas.style.display).toBe("none");
  ui.overlay.show(null); ui.overlay.show(result); expect(ui.canvas.style.display).toBe("block");
});
it("isolates pointer input and provides a way home", () => {
  const ui = setup(); ui.overlay.show(result);
  const pointer = ui.canvas.listeners.get("pointerdown")!;
  pointer({ clientX: 0, clientY: 0, preventDefault() {}, stopPropagation() {} });
  expect(ui.view).not.toHaveBeenCalled(); expect(ui.home).not.toHaveBeenCalled();
  pointer({ clientX: 500, clientY: 506, preventDefault() {}, stopPropagation() {} });
  expect(ui.home).toHaveBeenCalledOnce(); expect(ui.board.inert).toBe(false);
});
it.each([[390, 844], [568, 320]])("supports a %sx%s viewport and inspector occlusion", (width, height) => {
  const ui = setup(width, height); ui.overlay.show(result);
  expect(ui.canvas.style.width).toBe(`${width}px`); expect(ui.canvas.style.height).toBe(`${height}px`);
  ui.overlay.setObscured(true); expect(ui.canvas.style.display).toBe("none"); expect(ui.board.inert).toBe(false);
  ui.overlay.setObscured(false); expect(ui.canvas.style.display).toBe("block");
  ui.overlay.show(null); expect(ui.canvas.style.display).toBe("none"); expect(ui.board.inert).toBe(false);
});
