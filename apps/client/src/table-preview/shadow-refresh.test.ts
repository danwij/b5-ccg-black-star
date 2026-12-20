import { describe, expect, it, vi } from "vitest";
import { ArcRotateCamera, MeshBuilder, NullEngine, Scene, TransformNode, Vector3 } from "@babylonjs/core";
import { TablePreviewScreen } from "./table-preview-screen";
import { createDemoState } from "./demo-state";

describe("preview shadow invalidation", () => {
  it("does no frame work while hidden and resumes without losing the scene", () => {
    const screen = new TablePreviewScreen({} as HTMLCanvasElement,
      { onExit() {}, onAccessibility() {}, onContextLost() {} });
    const render = vi.fn();
    const getDeltaTime = vi.fn(() => 16);
    const visibility = { hidden: true };
    vi.stubGlobal("document", visibility);
    try {
      Reflect.set(screen, "scene", { textures: [], render });
      Reflect.set(screen, "engine", { getDeltaTime });
      Reflect.set(screen, "state", createDemoState([]));
      const frame = () => Reflect.get(screen, "frame").call(screen);
      frame();
      frame();
      expect(getDeltaTime).not.toHaveBeenCalled();
      expect(render).not.toHaveBeenCalled();
      visibility.hidden = false;
      frame();
      expect(getDeltaTime).toHaveBeenCalledTimes(1);
      expect(render).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });

  it("reuses idle shadows and refreshes them for movement, preview visibility and camera changes", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const screen = new TablePreviewScreen({ clientHeight: 720 } as HTMLCanvasElement,
      { onExit() {}, onAccessibility() {}, onContextLost() {} });
    try {
      const state = createDemoState(Array.from({ length: 8 }, (_, index) => ({ id: `face-${index}`, name: `Card ${index}` })));
      const card = state.cards.find(entry => entry.zone === "table")!;
      const root = new TransformNode(card.instanceId, scene);
      const edge = MeshBuilder.CreateBox("card-edge", {}, scene);
      const outline = MeshBuilder.CreatePlane("card-outline", {}, scene);
      edge.parent = outline.parent = root;
      edge.metadata = { cardId: card.instanceId };
      const camera = new ArcRotateCamera("camera", 0, .7, 10, Vector3.Zero(), scene);
      scene.activeCamera = camera;
      const resetRefreshCounter = vi.fn();
      for (const [key, value] of Object.entries({ state, scene, engine, camera, shadowMap: { resetRefreshCounter } })) Reflect.set(screen, key, value);
      Reflect.get(screen, "nodes").set(card.instanceId, { root, front: edge, back: edge, edge, outline, pickable: [edge] });
      const call = (method: string, ...args: unknown[]) => Reflect.get(screen, method).call(screen, ...args);
      call("frame");
      call("frame");
      expect(resetRefreshCounter).not.toHaveBeenCalled();

      call("applyPose", card.instanceId, { position: { x: 1, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } });
      expect(resetRefreshCounter).toHaveBeenCalledTimes(1);
      call("hoverFromPointer", edge);
      expect(edge.isVisible).toBe(false);
      expect(resetRefreshCounter).toHaveBeenCalledTimes(2);
      call("releaseHover");
      expect(edge.isVisible).toBe(true);
      expect(resetRefreshCounter).toHaveBeenCalledTimes(3);
      call("applyCamera");
      expect(resetRefreshCounter).toHaveBeenCalledTimes(4);

      // A hand floats above the board: its cards cast no shadow, cards in play do.
      const addShadowCaster = vi.fn(), removeShadowCaster = vi.fn();
      Reflect.set(screen, "shadows", { addShadowCaster, removeShadowCaster });
      const pose = { position: { x: 2, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } };
      call("applyPose", card.instanceId, pose);
      expect(addShadowCaster).toHaveBeenCalledWith(edge, false);
      expect(removeShadowCaster).not.toHaveBeenCalled();
      card.zone = "hand";
      call("applyPose", card.instanceId, pose);
      expect(removeShadowCaster).toHaveBeenCalledWith(edge, false);
      expect(addShadowCaster).toHaveBeenCalledTimes(1);
    } finally { scene.dispose(); engine.dispose(); }
  });
});
