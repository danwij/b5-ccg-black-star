import { afterEach, describe, expect, it, vi } from "vitest";
import { ArcRotateCamera, MeshBuilder, NullEngine, Scene, TransformNode, Vector3 } from "@babylonjs/core";
import { TablePreviewScreen } from "./table-preview-screen";
import { createDemoState } from "./demo-state";
import { frameCamera } from "./poses";

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });

function setup() {
  const engine = new NullEngine({ renderWidth: 1280, renderHeight: 720, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 4 });
  const scene = new Scene(engine);
  const canvas = { clientWidth: 1280, clientHeight: 720 } as HTMLCanvasElement;
  const screen = new TablePreviewScreen(canvas, { onExit() {}, onAccessibility() {}, onContextLost() {} });
  const state = createDemoState(Array.from({ length: 8 }, (_, i) => ({ id: `face-${i}`, name: `Card ${i}` })));
  const card = state.cards.find(card => card.zone === "table")!;
  state.cards = [card];
  const frame = frameCamera("medium", 1280 / 720, 0);
  const camera = new ArcRotateCamera("camera", frame.alpha, frame.beta, frame.radius,
    new Vector3(frame.target.x, frame.target.y, frame.target.z), scene);
  camera.fov = .8; scene.activeCamera = camera;
  const root = new TransformNode(card.instanceId, scene);
  const front = MeshBuilder.CreateBox("front", { width: 1.5, height: .05, depth: 2 }, scene);
  const outline = MeshBuilder.CreatePlane("outline", {}, scene);
  front.parent = outline.parent = root;
  const readout = { kind: "ordinary", normalDamage: 2, severeDamage: 0,
    abilities: [{ ability: "diplomacy", beforeDamage: 4, current: 2 }] };
  const live = { presentation: { publicCards: new Map([[card.instanceId, { damageReadout: readout }]]) } };
  for (const [key, value] of Object.entries({ state, live, scene, engine, camera, cameraFrame: frame,
    ui: { addControl: vi.fn() } })) Reflect.set(screen, key, value);
  Reflect.get(screen, "nodes").set(card.instanceId, { root, front, back: front, edge: front, outline, pickable: [front] });
  scene.render();
  const bounds = vi.spyOn(screen as unknown as { screenRectOf(node: TransformNode): unknown }, "screenRectOf");
  const call = (name: string, ...args: unknown[]) => Reflect.get(screen, name).call(screen, ...args);
  const layout = () => call("layoutDamageBadges");
  const plate = () => Reflect.get(screen, "damagePlates").get(card.instanceId);
  cleanups.push(() => { call("clearDamagePlates"); scene.dispose(); engine.dispose(); });
  return { screen, canvas, state, live, root, front, card, bounds, call, layout, plate };
}

describe("damage badge layout reuse", () => {
  it("keeps stationary badge output and refreshes it after movement, camera and resize changes", () => {
    const s = setup(); s.layout();
    const first = s.plate().plate.left;
    for (let i = 0; i < 5; i++) s.layout();
    expect(s.bounds).toHaveBeenCalledTimes(1);
    expect(s.plate().plate.left).toBe(first);
    s.call("applyPose", s.card.instanceId, { position: { x: 2, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } });
    s.layout(); expect(s.bounds).toHaveBeenCalledTimes(2);
    expect(s.plate().plate.left).not.toBe(first);
    Reflect.set(s.screen, "cameraFrame", frameCamera("high", 1280 / 720, 0));
    s.call("applyCamera"); s.layout(); expect(s.bounds).toHaveBeenCalledTimes(3);
    Object.assign(s.canvas, { clientWidth: 1000 }); s.layout();
    expect(s.bounds).toHaveBeenCalledTimes(4);
  });

  it("updates damage text, removes recovered badges and recreates cleared controls", () => {
    const s = setup(); s.layout();
    expect(s.plate().text.text).toContain("2");
    const next = { presentation: { publicCards: new Map([[s.card.instanceId, { damageReadout: {
      kind: "neutralized", normalDamage: 0, severeDamage: 1, abilities: [] } }]]) } };
    Reflect.set(s.screen, "live", next); s.layout();
    expect(s.plate().text.text).toContain("Neutralized");
    const old = s.plate().plate;
    s.call("clearDamagePlates"); s.layout();
    expect(s.plate().plate).not.toBe(old);
    Reflect.set(s.screen, "live", { presentation: { publicCards: new Map() } }); s.layout();
    expect(s.plate()).toBeUndefined();
  });

  it("follows animated hover bounds and restores badges after inspection or hover", () => {
    const s = setup(); s.layout();
    Reflect.set(s.screen, "hoverId", s.card.instanceId);
    const copy = s.root.clone("hover-copy", null)!;
    Reflect.set(s.screen, "hoverCopy", copy);
    s.layout(); const left = s.plate().plate.left;
    copy.position.x += 2; s.layout();
    expect(s.plate().plate.left).not.toBe(left);
    expect(s.bounds).toHaveBeenCalledTimes(3);
    Reflect.set(s.screen, "hoverId", null); Reflect.set(s.screen, "hoverCopy", null);
    s.layout(); s.layout(); expect(s.bounds).toHaveBeenCalledTimes(4);
    Reflect.set(s.screen, "state", { ...s.state, inspectingId: s.card.instanceId }); s.layout();
    expect(s.plate()).toBeUndefined();
    Reflect.set(s.screen, "state", { ...s.state, inspectingId: null }); s.layout();
    expect(s.plate()).toBeDefined();
  });
});
