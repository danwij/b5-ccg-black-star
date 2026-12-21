import { describe, expect, it } from "vitest";
import { ArcRotateCamera, Matrix, MeshBuilder, NullEngine, Scene, TransformNode, Vector3 } from "@babylonjs/core";
import { targetingLayout } from "./targeting-layout";
import { CARD_HEIGHT, CARD_WIDTH, frameCamera, projectNdc, tableDivider, type CardPose } from "./poses";
import { createDemoState, type DemoCard } from "./demo-state";
import { pickCardMesh } from "./card-picking";
import { TablePreviewScreen } from "./table-preview-screen";
import { createVisualCardPoseResolver, visualCardPose } from "./placement-geometry";

const card = (index: number): DemoCard => ({ instanceId: `card-${index}`, definitionId: `face-${index}`,
  name: `Card ${index}`, zone: "table", seat: index % 2 ? "opponent" : "player", order: index,
  primaryType: "Character", ambassador: false, rotated: index % 3 === 1,
  attachedTo: index === 2 ? "card-0" : undefined });

describe("card targeting layout", () => {
  it.each(["low", "medium", "high"] as const)("keeps targets unobstructed and pickable at %s camera elevation", preset => {
    for (const aspect of [390 / 700, 844 / 300, 16 / 9]) for (const count of [1, 4, 12, 30]) {
      const engine = new NullEngine({ renderWidth: 1000, renderHeight: Math.round(1000 / aspect), textureSize: 512,
        deterministicLockstep: false, lockstepMaxSteps: 4 });
      const scene = new Scene(engine);
      try {
        const frame = frameCamera(preset, aspect);
        const camera = new ArcRotateCamera("preview-camera", frame.alpha, frame.beta, frame.radius,
          new Vector3(frame.target.x, frame.target.y, frame.target.z), scene);
        camera.fov = 0.8;
        const cards = Array.from({ length: count + 8 }, (_, i) => card(i));
        const refs = new Set(cards.slice(0, count).map(card => card.instanceId));
        const right = aspect > 1 ? 0.4 : 0.94;
        const poses = targetingLayout(cards, refs, frame, -0.5, right);
        const meshes = cards.filter(card => poses.has(card.instanceId)).map(card => {
          const root = new TransformNode(card.instanceId, scene), pose = poses.get(card.instanceId)!;
          root.position.set(pose.position.x, pose.position.y, pose.position.z);
          root.rotation.set(pose.rotation.x, pose.rotation.y, pose.rotation.z);
          root.scaling.setAll(pose.scale!);
          const face = MeshBuilder.CreatePlane(`${card.instanceId}-front`, { width: CARD_WIDTH, height: CARD_HEIGHT }, scene);
          face.rotation.x = Math.PI / 2; face.parent = root; face.metadata = { cardId: card.instanceId };
          return face;
        });
        scene.render();
        const boxes = cards.slice(0, count).map((card, index) => {
          const root = meshes[index].parent as TransformNode;
          const points = [-1, 1].flatMap(x => [-1, 1].map(z => projectNdc(Vector3.TransformCoordinates(
            new Vector3(x * CARD_WIDTH / 2, 0, z * CARD_HEIGHT / 2), root.getWorldMatrix()), frame)));
          const box = { left: Math.min(...points.map(p => p.x)), right: Math.max(...points.map(p => p.x)),
            bottom: Math.min(...points.map(p => p.y)), top: Math.max(...points.map(p => p.y)) };
          expect(box.left).toBeGreaterThan(-0.5); expect(box.right).toBeLessThan(right);
          expect(box.bottom).toBeGreaterThan(-0.5); expect(box.top).toBeLessThan(0.76);
          const divider = projectNdc(tableDivider().position, frame).y;
          if (card.seat === "player") {
            expect(box.top).toBeLessThan(divider);
            expect(root.position.z).toBeGreaterThan(0);
          } else {
            expect(box.bottom).toBeGreaterThan(divider);
            expect(root.position.z).toBeLessThan(0);
          }
          expect(root.rotation.x).toBe(0); expect(root.rotation.z).toBe(0);
          const center = Vector3.Project(root.position, Matrix.Identity(), scene.getTransformMatrix(), camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight()));
          expect(pickCardMesh(scene, center.x, center.y)?.metadata.cardId).toBe(card.instanceId);
          return box;
        });
        boxes.forEach((a, i) => boxes.slice(i + 1).forEach(b => {
          expect(a.right <= b.left || b.right <= a.left || a.top <= b.bottom || b.top <= a.bottom).toBe(true);
        }));
        for (const card of cards.slice(count)) {
          const pose = poses.get(card.instanceId);
          if (!pose) continue;
          const divider = projectNdc(tableDivider().position, frame).y;
          expect(card.seat === "player" ? projectNdc(pose.position, frame).y < divider : projectNdc(pose.position, frame).y > divider).toBe(true);
        }
      } finally { scene.dispose(); engine.dispose(); }
    }
  });

  it("keeps discard choices in hand and does not rearrange the board for them", () => {
    const frame = frameCamera("medium", 1.6);
    const hand = { ...card(2), zone: "hand" as const };
    const discard = { ...card(3), zone: "discard" as const };
    expect(targetingLayout([card(0), card(1), hand, discard], new Set([hand.instanceId, discard.instanceId]), frame).size).toBe(0);
    const poses = targetingLayout([card(0), hand, discard], new Set(["card-0", hand.instanceId, discard.instanceId]), frame);
    expect([...poses.keys()]).toEqual(["card-0"]);
  });

  it("spreads targets in the order they lie on the table, whatever order the match lists them in", () => {
    const frame = frameCamera("medium", 1.6);
    for (const seat of ["player", "opponent"] as const) {
      const cards = ["Delenn", "Bester", "Cartagia", "Ako"].map((name, index) => ({ ...card(index), seat, name, rotated: false, attachedTo: undefined,
        ...(name === "Ako" || name === "Bester" ? {} : { placementArea: "support" }) }));
      const resting = createVisualCardPoseResolver(cards, frame);
      const poses = targetingLayout(cards, new Set(cards.map(entry => entry.instanceId)), frame);
      const reading = (pose: (id: string) => CardPose) => cards.map(entry => ({ name: entry.name, at: projectNdc(pose(entry.instanceId).position, frame) }))
        .sort((a, b) => Math.abs(a.at.y - b.at.y) > 0.1 ? b.at.y - a.at.y : a.at.x - b.at.x).map(entry => entry.name);
      expect(reading(id => poses.get(id)!)).toEqual(reading(resting));
      expect(reading(resting)).not.toEqual(cards.map(entry => entry.name));
    }
  });

  it("uses the field seat for attached and foreign cards", () => {
    const foreign = { ...card(0), placementSeat: "opponent" as const };
    const frame = frameCamera("medium", 1.6);
    const pose = targetingLayout([foreign], new Set([foreign.instanceId]), frame).get(foreign.instanceId)!;
    expect(pose.position.z).toBeLessThan(0);
    expect(pose.rotation.y).toBe(Math.PI);
  });

  it("leaves hidden cards private and returns to the committed layout when targeting ends", () => {
    const state = createDemoState(Array.from({ length: 8 }, (_, i) => ({ id: `face-${i}`, name: `Card ${i}` })));
    const screen = new TablePreviewScreen({ clientWidth: 1280, clientHeight: 800 } as HTMLCanvasElement,
      { onExit() {}, onAccessibility() {}, onContextLost() {} });
    const frame = frameCamera("medium", 1.6);
    Reflect.set(screen, "state", state); Reflect.set(screen, "cameraFrame", frame);
    const target = state.cards.find(card => card.zone === "table")!;
    const original = structuredClone(state.cards);
    const base = visualCardPose(state, target.instanceId, frame);
    Reflect.set(screen, "live", { targetCardRefs: new Set([target.instanceId]) });
    const poseOf = (id: string) => Reflect.get(screen, "poseOf").call(screen, id);
    expect(poseOf(target.instanceId)).not.toEqual(base);
    const cache = Reflect.get(screen, "targetPoses").call(screen);
    expect(Reflect.get(screen, "targetPoses").call(screen)).toBe(cache);
    const hand = state.cards.find(card => card.zone === "hand")!;
    Reflect.set(screen, "live", { targetCardRefs: new Set([hand.instanceId]) });
    expect(poseOf(hand.instanceId)).toEqual(visualCardPose(state, hand.instanceId, frame));
    expect(poseOf(target.instanceId)).toEqual(base);
    Reflect.set(screen, "live", { targetCardRefs: new Set() });
    expect(poseOf(target.instanceId)).toEqual(base);
    expect(state.cards).toEqual(original);
    const hidden = { ...card(99), definitionId: "hidden" };
    expect(targetingLayout([hidden], new Set([hidden.instanceId]), frame).size).toBe(0);
    expect(targetingLayout(state.cards, new Set(["departed-card"]), frame).size).toBe(0);
  });
});
