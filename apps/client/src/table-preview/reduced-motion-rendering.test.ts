import { afterEach, expect, it, vi } from "vitest";
import { createDemoState } from "./demo-state";
import { TablePreviewScreen } from "./table-preview-screen";

afterEach(() => vi.unstubAllGlobals());

function setup(reducedMotion = true) {
  const document = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", {});
  const canvas = Object.assign(new EventTarget(), { clientWidth: 1280, clientHeight: 720 }) as unknown as HTMLCanvasElement;
  const onFrame = vi.fn();
  const screen = new TablePreviewScreen(canvas, { onExit() {}, onAccessibility() {}, onContextLost() {}, onFrame });
  let callback: (() => void) | undefined;
  const engine = {
    getDeltaTime: () => 16,
    areAllEffectsReady: vi.fn(() => true),
    runRenderLoop: (render: () => void) => { callback = render; },
    stopRenderLoop: () => { callback = undefined; },
    onContextLostObservable: { removeCallback() {} },
    resize() {},
    getHardwareScalingLevel: () => 1,
    setHardwareScalingLevel() {},
    dispose() {},
  };
  const render = vi.fn();
  const state = { ...createDemoState([]), reducedMotion };
  Reflect.set(screen, "engine", engine);
  Reflect.set(screen, "scene", { textures: [], render, dispose() {} });
  Reflect.set(screen, "state", state);
  const step = () => callback?.();
  const invalidate = () => Reflect.get(screen, "requestRender").call(screen);
  const visible = (value: boolean) => {
    document.hidden = !value;
    document.dispatchEvent(new Event("visibilitychange"));
  };
  screen.activate();
  return { screen, state, engine, render, onFrame, step, invalidate, visible, scheduled: () => Boolean(callback) };
}

it("draws one reduced-motion frame, coalesces redraws, and wakes after a resize", () => {
  const { screen, render, step, invalidate, onFrame, scheduled } = setup();
  step();
  for (let i = 0; i < 120; i++) step();
  expect(render).toHaveBeenCalledTimes(1);
  expect(onFrame).toHaveBeenCalledTimes(1);
  expect(scheduled()).toBe(false);

  invalidate();
  invalidate();
  screen.resize(1280, 720);
  step();
  step();
  expect(render).toHaveBeenCalledTimes(2);
  expect(scheduled()).toBe(false);
  screen.dispose();
});

it("keeps drawing until asynchronous effects settle and honors invalidation during a frame", () => {
  const { screen, engine, onFrame, render, step, invalidate, scheduled } = setup();
  engine.areAllEffectsReady.mockReturnValueOnce(false);
  step();
  expect(scheduled()).toBe(true);
  onFrame.mockImplementationOnce(invalidate);
  step();
  expect(scheduled()).toBe(true);
  step();
  expect(scheduled()).toBe(false);
  expect(render).toHaveBeenCalledTimes(3);
  screen.dispose();
});

it("pauses in a hidden tab, draws on return, and removes its visibility listener on disposal", () => {
  const { screen, render, step, invalidate, visible, scheduled } = setup();
  visible(false);
  invalidate();
  step();
  expect(render).not.toHaveBeenCalled();
  expect(scheduled()).toBe(false);
  visible(true);
  step();
  expect(render).toHaveBeenCalledTimes(1);
  screen.dispose();
  visible(false);
  visible(true);
  invalidate();
  expect(scheduled()).toBe(false);
});

it("keeps normal motion continuous and returns to idle when reduced motion is enabled", () => {
  const { screen, render, step, scheduled } = setup(false);
  for (let i = 0; i < 5; i++) step();
  expect(render).toHaveBeenCalledTimes(5);
  expect(scheduled()).toBe(true);
  screen.perform("motion");
  step();
  step();
  expect(render).toHaveBeenCalledTimes(6);
  expect(scheduled()).toBe(false);
  screen.perform("motion");
  step();
  step();
  expect(render).toHaveBeenCalledTimes(8);
  expect(scheduled()).toBe(true);
  screen.dispose();
});
