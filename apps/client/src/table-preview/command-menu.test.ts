import { expect, it, vi } from "vitest";
import { TablePreviewScreen } from "./table-preview-screen";
import { createDemoState } from "./demo-state";

it.each([1280])("does not create or interact with an unauthorized command menu at width %s", width => {
  const screen = new TablePreviewScreen({ clientWidth: width, clientHeight: 800 } as HTMLCanvasElement,
    { onExit() {}, onAccessibility() {}, onContextLost() {} });
  const live = { actions: [], status: "", presentation: { publicCards: new Map() } };
  Reflect.set(screen, "live", live);
  Reflect.set(screen, "state", createDemoState([]));
  const call = (method: string, ...args: unknown[]) => Reflect.get(screen, method).call(screen, ...args);
  const ui = { addControl: vi.fn() };
  expect(call("buildCommandMenu", ui)).toBeNull();
  expect(ui.addControl).not.toHaveBeenCalled();
  for (const field of ["controlPanel", "menuTab", "controlStack", "controlScroll", "liveActions", "drawerButton", "handButton", "moreButton", "phoneHud", "handScroll"])
    expect(Reflect.get(screen, field)).toBeNull();
  for (const action of ["drawer", "hand", "more"]) call("perform", action);
  call("setDrawer", true);
  call("setPhoneSheet", "hand", true);
  screen.prepareTutorialArea("controls");
  expect(Reflect.get(screen, "drawerExpanded")).toBe(false);
  expect(Reflect.get(screen, "phoneSheet")).toBe("actions");
  expect(call("chromeLayout").board).toEqual({ x: 0, y: 0, w: width, h: 800 });
  expect(call("overControls", 10, 400)).toBe(false);
  expect(call("overControls", 10, 790)).toBe(false);
  expect(screen.getControlScreenRects()).toEqual([]);
  expect(screen.getActions().some(action => ["drawer", "hand", "more"].includes(action.id))).toBe(false);
});

it("creates command controls only when explicitly enabled", () => {
  const screen = new TablePreviewScreen({ clientWidth: 1280, clientHeight: 800 } as HTMLCanvasElement,
    { onExit() {}, onAccessibility() {}, onContextLost() {} });
  Reflect.set(screen, "live", { showCommandMenu: true });
  const controls: Array<{ name: string; dispose(): void }> = [];
  const stack = Reflect.get(screen, "buildCommandMenu").call(screen, { addControl: (control: typeof controls[number]) => controls.push(control) });
  expect(stack).not.toBeNull();
  expect(controls.map(control => control.name)).toContain("controls");
  expect(controls.map(control => control.name)).toContain("menu-tab");
  expect(Reflect.get(screen, "controlPanel")).not.toBeNull();
  for (const control of controls) control.dispose();
});

it("keeps on-table decisions synchronized without constructing command controls", () => {
  const screen = new TablePreviewScreen({ clientWidth: 1280, clientHeight: 800 } as HTMLCanvasElement,
    { onExit() {}, onAccessibility() {}, onContextLost() {} });
  Reflect.set(screen, "live", {});
  for (const method of ["syncTransport", "syncDiscardBrowser", "syncTurnPrompt", "paintFocus"]) {
    Reflect.set(screen, method, vi.fn());
  }
  Reflect.get(screen, "syncLiveControls").call(screen);
  expect(Reflect.get(screen, "syncTurnPrompt")).toHaveBeenCalledOnce();
  expect(Reflect.get(screen, "liveActions")).toBeNull();
});

it("keeps phone play controls independent of the admin drawer and removes them on desktop resize", () => {
  const canvas = { clientWidth: 390, clientHeight: 800 } as HTMLCanvasElement;
  const screen = new TablePreviewScreen(canvas, { onExit() {}, onAccessibility() {}, onContextLost() {} });
  Reflect.set(screen, "live", { actions: [{ id: "legal:pass", label: "Pass", disabled: false }], status: "",
    boardChoiceActions: [{ id: "legal:pass", label: "Pass", disabled: false }], presentation: { publicCards: new Map() } });
  Reflect.set(screen, "state", createDemoState([]));
  const controls: Array<{ name: string; dispose(): void }> = [];
  Reflect.set(screen, "ui", { addControl: (control: typeof controls[number]) => controls.push(control) });
  const call = (method: string, ...args: unknown[]) => Reflect.get(screen, method).call(screen, ...args);
  expect(call("buildCommandMenu", Reflect.get(screen, "ui"))).toBeNull();
  call("syncControlPanel");
  expect(controls.map(control => control.name)).toContain("phone-controls");
  expect(controls.map(control => control.name)).not.toContain("menu-tab");
  expect(Reflect.get(screen, "menuTab")).toBeNull();
  for (const id of ["drawer", "hand", "more", "legal:pass"])
    expect(screen.getActions().some(action => action.id === id)).toBe(true);
  Object.assign(canvas, { clientWidth: 1280 });
  call("syncControlPanel");
  expect(Reflect.get(screen, "controlPanel")).toBeNull();
  expect(screen.getActions().some(action => action.id === "drawer")).toBe(false);
  expect(call("overControls", 10, 400)).toBe(false);
  Object.assign(canvas, { clientWidth: 390 });
  expect(call("syncControlPanel")).not.toBeNull();
  expect(Reflect.get(screen, "menuTab")).toBeNull();
  for (const control of controls) control.dispose();
});
