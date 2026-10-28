import { afterEach, expect, it, vi } from "vitest";
import { Container, EventBoundary, FederatedPointerEvent, Text } from "pixi.js";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import { buildCardInspector } from "./card-inspector";

// Keep real Pixi containers/events; text measurement and artwork require a browser.
vi.mock("pixi.js", async (original) => {
  const pixi = await original<typeof import("pixi.js")>();
  return { ...pixi, Text: class extends pixi.Container {
    text: string;
    anchor = { set: vi.fn() };
    constructor(options: { text: string }) {
      super();
      this.text = options.text;
    }
    get height() { return 1200; }
  } };
});
vi.mock("./card-view", () => ({ composeCard: async () => new Container() }));

afterEach(() => vi.unstubAllGlobals());

it("redraws ruling navigation and scrolling with the app ticker stopped", async () => {
  const listeners = new Map<string, (event: unknown) => void>();
  const open = vi.fn();
  vi.stubGlobal("window", {
    addEventListener: (name: string, listener: (event: unknown) => void) => listeners.set(name, listener),
    removeEventListener: (name: string) => listeners.delete(name),
    location: { origin: "http://localhost:3000" }, open,
  });
  const render = vi.fn();
  const close = vi.fn();
  const handle = await buildCardInspector({
    name: "Test card", primaryType: "Event", rulesText: "Printed text", boldText: "", flavorText: "",
    rulings: ["First ruling", "Second ruling"].map((text, index) => ({
      id: String(index), kind: "clarification", text, ruleset: "published-original-v1",
      sourceTitle: "Rulings", sourceUrl: "https://example.com/rulings.pdf#page=2",
      locator: "Page 2", rulingDate: "2000-01-01",
    })),
  } as OwnerCardFace, 1024, 768, close, undefined, render);
  const overlay = handle.root.children.find((child) => child.zIndex === 10) as Container;
  const tap = (parent: Container, label: string) => {
    const control = parent.children.find((child) => child instanceof Container &&
      child.children.some((caption) => caption instanceof Text && caption.text === label))!;
    render.mockClear();
    control.emit("pointertap", new FederatedPointerEvent(new EventBoundary()));
    expect(render).toHaveBeenCalledOnce();
  };
  const content = () => (overlay.children.find((child) => child instanceof Container &&
    child.children.some((text) => text instanceof Text)) as Container).children[0] as Text;
  try {
    expect(overlay.visible).toBe(false);
    tap(handle.root, "Rulings (2) · open");
    expect(overlay.visible).toBe(true);
    expect(content().text).toContain("First ruling");
    tap(overlay, "Next");
    expect(content().text).toContain("Second ruling");
    tap(overlay, "Previous");
    expect(content().text).toContain("First ruling");
    tap(overlay, "↓");
    expect(content().y).toBe(-120);
    tap(overlay, "↑");
    expect(content().y).toBe(0);
    tap(overlay, "Open citation");
    expect(open).toHaveBeenCalledWith("https://example.com/rulings.pdf#page=2", "_blank", "noopener,noreferrer");
    tap(overlay, "Back to card");
    expect(overlay.visible).toBe(false);
    for (const key of ["Tab", "Enter", "Escape"]) {
      render.mockClear();
      listeners.get("keydown")!({ key, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() });
      expect(render).toHaveBeenCalledOnce();
      if (key === "Enter") expect(overlay.visible).toBe(true);
    }
    expect(overlay.visible).toBe(false);
    expect(close).not.toHaveBeenCalled();
  } finally {
    handle.dispose();
  }
  expect(listeners.has("keydown")).toBe(false);
});
