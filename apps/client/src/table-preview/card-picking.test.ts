import { describe, expect, it, vi } from "vitest";
import { ArcRotateCamera, MeshBuilder, NullEngine, Scene, Vector3, Matrix, TransformNode } from "@babylonjs/core";
import { TablePreviewScreen } from "./table-preview-screen";
import { createDemoState } from "./demo-state";
import { pickCardMesh } from "./card-picking";
import { CARD_HEIGHT, CARD_WIDTH, frameCamera, handFocusPose, layoutPose, type CardPose } from "./poses";

describe("rendered hand picking", () => {
  it.each([false,true])("keeps ineligible cards opaque during a target choice (exhausted: %s)", rotated => {
    const engine=new NullEngine(),scene=new Scene(engine);
    const screen=new TablePreviewScreen({} as HTMLCanvasElement,{onExit(){},onAccessibility(){},onContextLost(){}});
    try {
      const state=createDemoState(Array.from({length:8},(_,i)=>({id:`face-${i}`,name:`Card ${i}`})));
      Reflect.set(screen,"state",state);
      const cards=state.cards.filter(card=>card.zone==="table").slice(0,2);
      cards[0].rotated=rotated;
      const nodes=cards.map(card=>{
        const root=new TransformNode(card.instanceId,scene);
        const front=MeshBuilder.CreatePlane(`${card.instanceId}-front`,{},scene);
        const back=MeshBuilder.CreatePlane(`${card.instanceId}-back`,{},scene);
        const edge=MeshBuilder.CreateBox(`${card.instanceId}-edge`,{},scene);
        const outline=MeshBuilder.CreatePlane(`${card.instanceId}-outline`,{},scene);
        for(const mesh of [front,back,edge,outline])mesh.parent=root;
        const value={root,front,back,edge,outline,pickable:[front,back,edge]};
        Reflect.get(screen,"nodes").set(card.instanceId,value);return value;
      });
      Reflect.set(screen,"live",{decisionFocus:{prompt:"Choose a target",refs:new Set([cards[1].instanceId])}});
      const apply=()=>cards.forEach(card=>Reflect.get(screen,"applyPose").call(screen,card.instanceId,{position:{x:0,y:0,z:0},rotation:{x:0,y:rotated?Math.PI/2:0,z:0}}));
      apply();
      expect(nodes[0].pickable.map(mesh=>mesh.visibility)).toEqual([1,1,1]);
      expect(nodes[0].outline.isEnabled()).toBe(false);
      expect(nodes[1].outline.isEnabled()).toBe(true);
      expect(nodes.every(node=>node.pickable.every(mesh=>mesh.isPickable))).toBe(true);
      Reflect.set(screen,"live",undefined);apply();
      expect(nodes.every(node=>node.pickable.every(mesh=>mesh.visibility===1))).toBe(true);
    }finally{scene.dispose();engine.dispose();}
  });
  it("restores opponent cards to scene depth after inspecting them above the station", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const screen = new TablePreviewScreen({} as HTMLCanvasElement, { onExit() {}, onAccessibility() {}, onContextLost() {} });
    try {
      const faces = Array.from({ length: 8 }, (_, index) => ({ id: `face-${index}`, name: `Card ${index}` }));
      const state = createDemoState(faces, { opponentFaces: faces });
      Reflect.set(screen, "state", state);
      const card = state.cards.find(entry => entry.seat === "opponent" && entry.zone === "table")!;
      const root = new TransformNode("opponent-card", scene);
      const front = MeshBuilder.CreatePlane("opponent-front", {}, scene);
      const outline = MeshBuilder.CreatePlane("opponent-outline", {}, scene);
      front.parent = outline.parent = root;
      Reflect.get(screen, "nodes").set(card.instanceId, { root, front, back: front, edge: front, outline, pickable: [front] });
      const applyPose = () => Reflect.get(screen, "applyPose").call(screen, card.instanceId,
        { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } });
      applyPose();
      expect([front.renderingGroupId, outline.renderingGroupId]).toEqual([0, 0]);
      state.inspectingId = card.instanceId;
      applyPose();
      expect([front.renderingGroupId, outline.renderingGroupId]).toEqual([2, 2]);
      state.inspectingId = null;
      applyPose();
      expect([front.renderingGroupId, outline.renderingGroupId]).toEqual([0, 0]);
      card.seat = "player";
      applyPose();
      expect([front.renderingGroupId, outline.renderingGroupId]).toEqual([1, 1]);
    } finally { scene.dispose(); engine.dispose(); }
  });

  it.each(["hand", "table"] as const)("hides the %s source during enlargement while keeping its stationary hit region", (zone) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const screen = new TablePreviewScreen({} as HTMLCanvasElement, { onExit() {}, onAccessibility() {}, onContextLost() {} });
    try {
      const state = createDemoState(Array.from({ length: 12 }, (_, index) => ({ id: `face-${index}`, name: `Card ${index}` })));
      Reflect.set(screen, "state", state);
      const card = state.cards.find((entry) => entry.zone === zone)!;
      const root = new TransformNode(card.instanceId, scene);
      root.position.set(3, 2, 1);
      const front = MeshBuilder.CreatePlane("source-front", {}, scene);
      front.parent = root;
      front.metadata = { cardId: card.instanceId };
      const outline = MeshBuilder.CreatePlane("source-outline", {}, scene);
      outline.parent = root;
      const nodes = Reflect.get(screen, "nodes") as Map<string, unknown>;
      nodes.set(card.instanceId, { root, front, back: front, edge: front, outline, pickable: [front] });
      Reflect.get(screen, "hoverFromPointer").call(screen, front);
      expect(root.position.asArray()).toEqual([3, 2, 1]);
      expect(front.isVisible).toBe(false);
      expect(front.isPickable).toBe(true);
      const camera = new ArcRotateCamera("source-picking", -Math.PI / 2, Math.PI / 2, 5, root.position.clone(), scene);
      scene.activeCamera = camera;
      scene.render();
      expect(pickCardMesh(scene, engine.getRenderWidth() / 2, engine.getRenderHeight() / 2)).toBe(front);
      const copy = Reflect.get(screen, "hoverCopy") as TransformNode;
      expect(copy).toBeTruthy();
      for (const mesh of copy.getChildMeshes()) {
        expect(mesh.isVisible).toBe(true);
        expect(mesh.isPickable).toBe(false);
        expect(mesh.metadata).toBeNull();
        expect(mesh.renderingGroupId).toBe(2);
      }
      Reflect.get(screen, "releaseHover").call(screen);
      expect(copy.isDisposed()).toBe(true);
      expect(front.isVisible).toBe(true);
      Reflect.get(screen, "hoverFromPointer").call(screen, front);
      expect(front.isVisible).toBe(false);
      Reflect.get(screen, "dismissHover").call(screen);
      expect(front.isVisible).toBe(true);
      expect(root.position.asArray()).toEqual([3, 2, 1]);
    } finally { scene.dispose(); engine.dispose(); }
  });

  it("keeps the enlarged card up through a match update until that card leaves its zone", async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const screen = new TablePreviewScreen({} as HTMLCanvasElement, { onExit() {}, onAccessibility() {}, onContextLost() {} });
    try {
      const state = createDemoState(Array.from({ length: 12 }, (_, index) => ({ id: `face-${index}`, name: `Card ${index}` })));
      const card = state.cards.find(entry => entry.zone === "hand")!;
      const root = new TransformNode(card.instanceId, scene);
      const front = MeshBuilder.CreatePlane("source-front", {}, scene);
      front.parent = root; front.metadata = { cardId: card.instanceId };
      const outline = MeshBuilder.CreatePlane("source-outline", {}, scene); outline.parent = root;
      Object.assign(screen, { state, scene, buildCards() {}, applyPose() {}, syncView() {} });
      Reflect.get(screen, "nodes").set(card.instanceId, { root, front, back: front, edge: front, outline, pickable: [front] });
      Reflect.get(screen, "hoverFromPointer").call(screen, front);
      Reflect.get(screen, "advanceHover").call(screen, 1000);
      const raised = (Reflect.get(screen, "hoverCopy") as TransformNode).position.asArray();
      const onPreview = vi.fn();
      const update = (cards: typeof state.cards) => screen.updateLive({
        presentation: { state: { ...state, cards }, faces: [], publicCards: new Map() },
        status: "", actions: [], onAction() {}, onCard() {}, onPreview,
      } as unknown as Parameters<typeof screen.updateLive>[0]);

      await update(state.cards.map(entry => ({ ...entry })));
      expect(Reflect.get(screen, "hoverId")).toBe(card.instanceId);
      Reflect.get(screen, "advanceHover").call(screen, 0);
      expect((Reflect.get(screen, "hoverCopy") as TransformNode).position.asArray()).toEqual(raised); // no second rise
      expect(front.isVisible).toBe(false);
      expect(onPreview).not.toHaveBeenCalled(); // would pause a running replay

      await update(state.cards.map(entry => entry.instanceId === card.instanceId ? { ...entry, zone: "table" as const } : entry));
      expect(Reflect.get(screen, "hoverId")).toBeNull();
      expect(front.isVisible).toBe(true);
    } finally { scene.dispose(); engine.dispose(); }
  });

  it("blocks only the side preview rectangle, leaving the hand below it interactive", () => {
    const screen = new TablePreviewScreen({} as HTMLCanvasElement, { onExit() {}, onAccessibility() {}, onContextLost() {} });
    Reflect.set(screen, "previewStyle", "side");
    Reflect.set(screen, "sidePreview", { isVisible: true });
    const over = Reflect.get(screen, "pointerOverSidePreview").bind(screen);
    expect(over(1200, 450, 1400, 900)).toBe(true);
    expect(over(1200, 850, 1400, 900)).toBe(false);
    expect(over(1200, 40, 1400, 900)).toBe(false);
  });

  it("follows the nearest rendered face as a hand card rises over its neighbors", () => {
    const engine = new NullEngine({ renderWidth: 1000, renderHeight: 600, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 4 });
    const scene = new Scene(engine);
    try {
      for (const preset of ["low", "medium", "high"] as const) {
        const frame = frameCamera(preset, 1000 / 600);
        const camera = new ArcRotateCamera("camera", frame.alpha, frame.beta, frame.radius, new Vector3(frame.target.x, frame.target.y, frame.target.z), scene);
        camera.fov = 0.8;
        scene.activeCamera = camera;
        const meshes = [0, 1, 2, 3, 4].map((order) => {
          // Same local face orientation as makeCard's front plane.
          const root = MeshBuilder.CreatePlane(`card-${order}`, { width: CARD_WIDTH, height: CARD_HEIGHT }, scene);
          root.metadata = { cardId: `card-${order}` };
          root.parent = new TransformNode(`root-${order}`, scene);
          root.rotation.x = Math.PI / 2;
          return root;
        });
        const apply = (order: number, pose: CardPose) => {
          const mesh = meshes[order]!.parent as TransformNode;
          mesh.rotation.set(pose.rotation.x, pose.rotation.y, pose.rotation.z);
          mesh.position.set(pose.position.x, pose.position.y, pose.position.z);
          mesh.scaling.setAll(pose.scale ?? 1);
          mesh.computeWorldMatrix(true);
        };
        const base = (order: number) => layoutPose({ zone: "hand", order, handCount: 5, deckCount: 16, camera: frame });
        meshes.forEach((_, order) => apply(order, base(order)));
        scene.render();
        const screenPoint = (pose: CardPose) => Vector3.Project(new Vector3(pose.position.x, pose.position.y, pose.position.z), Matrix.Identity(), scene.getTransformMatrix(), camera.viewport.toGlobal(1000, 600));
        const center = screenPoint(base(4));
        expect(pickCardMesh(scene, center.x, center.y)?.metadata.cardId).toBe("card-4");
        const raised = handFocusPose(base(0), frame);
        apply(0, raised);
        scene.render();
        const focused = screenPoint(raised);
        expect(pickCardMesh(scene, focused.x, focused.y)?.metadata.cardId).toBe("card-0");
        const ground = MeshBuilder.CreateGround("non-card", { width: 100, height: 100 }, scene);
        expect(pickCardMesh(scene, 500, 100)).toBeNull();
        ground.dispose();
        meshes.forEach((mesh) => mesh.parent!.dispose());
        camera.dispose();
      }
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});
