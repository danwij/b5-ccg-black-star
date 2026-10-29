import { afterEach, describe, expect, it, vi } from "vitest";
import { createDemoState, selectCard } from "./demo-state";
import { TablePreviewScreen } from "./table-preview-screen";

afterEach(() => vi.unstubAllGlobals());

function screen() {
  const view = new TablePreviewScreen({ hasPointerCapture: () => false, style: {} } as unknown as HTMLCanvasElement,
    { onExit() {}, onAccessibility() {}, onContextLost() {} });
  const state = selectCard(createDemoState(Array.from({ length: 8 }, (_, i) => ({ id: `face-${i}`, name: `Card ${i}` }))), "demo-3").state;
  Reflect.set(view, "state", state);
  return view;
}

describe("placement query lifetime", () => {
  it("ignores an old response after another hand card is selected", async () => {
    const responses: Array<(value: unknown) => void> = [];
    vi.stubGlobal("fetch", vi.fn(() => new Promise(resolve => responses.push(resolve))));
    const view = screen();
    const refresh = () => Reflect.get(view, "refreshPlacement").call(view);
    refresh();
    Reflect.set(view, "state", selectCard(Reflect.get(view, "state"), "demo-4").state);
    refresh();
    responses[0]!({ ok: true, json: async () => ({ targets: [{ id: "old", kind: "area", label: "Old" }], reason: "Old" }) });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(Reflect.get(view, "state").placement).toMatchObject({ sourceId: "demo-4", preview: { targets: [] } });
    responses[1]!({ ok: true, json: async () => ({ targets: [{ id: "new", kind: "area", label: "New" }], reason: "New" }) });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(Reflect.get(view, "state").placement.preview.targets[0].id).toBe("new");
  });

  it("restores the prior selection on drag cancellation and ignores its pending response", async () => {
    let respond!: (value: unknown) => void;
    vi.stubGlobal("fetch", () => new Promise(resolve => { respond = resolve; }));
    const view = screen(), cards = Reflect.get(view, "state").cards;
    Reflect.get(view, "refreshPlacement").call(view);
    Reflect.set(view, "drag", { id: "demo-3", pointerId: 1, active: true, previous: "demo-0" });
    Reflect.get(view, "cancelDrag").call(view);
    respond({ ok: true, json: async () => ({ targets: [{ id: "old", kind: "area", label: "Old" }], reason: "" }) });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(Reflect.get(view, "state").selectedId).toBe("demo-0");
    expect(Reflect.get(view, "state").cards).toBe(cards);
    expect(Reflect.get(view, "state").placement).toBeUndefined();
  });

  it("fails closed when the backend is unavailable", async () => {
    vi.stubGlobal("fetch", async () => { throw new Error("Offline"); });
    const view = screen();
    Reflect.get(view, "refreshPlacement").call(view);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(Reflect.get(view, "state").placement.preview.targets).toEqual([]);
    expect(view.getActions().find(action => action.id === "play")?.disabled).toBe(true);
  });
});
