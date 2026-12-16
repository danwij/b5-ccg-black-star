import { expect, it, vi } from "vitest";
import { ArcRotateCamera, NullEngine, Scene, TransformNode, Vector3 } from "@babylonjs/core";
import { TablePreviewScreen } from "./table-preview-screen";
import { frameCamera } from "./poses";
import { visibleTutorialTargets } from "../tutorial-highlight";
import type { SeatObservation } from "@b5/rules-api";
import { savedValue } from "../recordings/saved-board";
import { matchPresentation } from "./match-presentation";

it("reveals the current area's phone sheet after crossing the responsive breakpoint", () => {
  const screen = Object.create(TablePreviewScreen.prototype) as TablePreviewScreen;
  let compact = false;
  const setPhoneSheet = vi.fn(), setDrawer = vi.fn();
  Object.assign(screen,{chromeLayout:()=>({compact}),setPhoneSheet,setDrawer});
  screen.prepareTutorialArea("tensions");
  expect(setPhoneSheet).not.toHaveBeenCalled();
  compact = true;
  screen.prepareTutorialArea("tensions");
  expect(setPhoneSheet).toHaveBeenCalledExactlyOnceWith("more",true);
  screen.prepareTutorialArea("tensions");
  expect(setPhoneSheet).toHaveBeenCalledTimes(1);
  screen.prepareTutorialArea("hand");
  expect(setPhoneSheet).toHaveBeenLastCalledWith("hand",true);
  screen.prepareTutorialArea("support");
  expect(setDrawer).toHaveBeenLastCalledWith(false);
});

it.each(["low", "medium", "high"] as const)("projects empty tutorial areas onto their real table positions with the %s camera", preset => {
  const engine = new NullEngine(), scene = new Scene(engine);
  const frame = frameCamera(preset,1280/800);
  const camera = new ArcRotateCamera("camera",frame.alpha,frame.beta,frame.radius,new Vector3(frame.target.x,frame.target.y,frame.target.z),scene);
  camera.fov = 0.8;
  const screen = Object.create(TablePreviewScreen.prototype) as TablePreviewScreen;
  const state = matchPresentation(savedValue<Record<string, {observation: SeatObservation}>>("tutorial-lessons").first!.observation,[]).state;
  const before = JSON.stringify(state);
  Object.assign(screen,{engine,camera,cameraFrame:frame,state,nodes:new Map(),canvas:{clientWidth:1280,clientHeight:800},
    chromeLayout:()=>({compact:false,panel:{x:0,y:0,w:280,h:800}})});
  try {
    for (const area of ["support","agenda","aftermath","discard","conflicts","opponent"] as const) {
      const targets = screen.getTutorialAreaRects(area);
      expect(targets,area).toHaveLength(1);
      expect(visibleTutorialTargets(targets,1280,800),area).toHaveLength(1);
      expect(targets[0].w).toBeGreaterThan(10);
      expect(targets[0].h).toBeGreaterThan(10);
    }
    const agenda = screen.getTutorialAreaRects("agenda")[0];
    const support = screen.getTutorialAreaRects("support")[0];
    // Camera angle can align their left edges; the projected area centers must remain distinct.
    expect(Math.hypot(agenda.x + agenda.w/2 - support.x - support.w/2,
      agenda.y + agenda.h/2 - support.y - support.h/2)).toBeGreaterThan(20);
    expect(JSON.stringify(state)).toBe(before);
  } finally {scene.dispose();engine.dispose();}
});

it("outlines each card where it is drawn, following movement and the hover copy", () => {
  const engine = new NullEngine(), scene = new Scene(engine), frame = frameCamera("medium",1280/800);
  const camera = new ArcRotateCamera("camera",frame.alpha,frame.beta,frame.radius,new Vector3(frame.target.x,frame.target.y,frame.target.z),scene);
  const screen = Object.create(TablePreviewScreen.prototype) as TablePreviewScreen;
  const state = matchPresentation(savedValue<Record<string, {observation: SeatObservation}>>("tutorial-lessons").first!.observation,[]).state;
  const hand = state.cards.filter(card => card.seat === "player" && card.zone === "hand");
  const nodes = new Map(hand.map((card,index) => {
    const root = new TransformNode(card.instanceId,scene);
    root.position.x = index; root.position.y = index * 0.1;
    return [card.instanceId,{root}] as const;
  }));
  Object.assign(screen,{engine,camera,cameraFrame:frame,state,nodes,canvas:{clientWidth:1280,clientHeight:800},
    chromeLayout:()=>({compact:false,panel:{x:0,y:0,w:280,h:800}})});
  try {
    expect(hand.length).toBeGreaterThan(1);
    const targets = screen.getTutorialAreaRects("hand");
    expect(targets).toHaveLength(hand.length);
    expect(targets.every(target => target.corners?.length === 4)).toBe(true);

    const ref = hand[0].instanceId, root = nodes.get(ref)!.root;
    const start = screen.getTutorialCardRect(ref)!;
    root.position.x += 1;
    const moved = screen.getTutorialCardRect(ref)!;
    expect(Math.abs(moved.x - start.x)).toBeGreaterThan(20);
    root.rotation.y = 0.4;
    const [a, b] = screen.getTutorialCardRect(ref)!.corners!;
    expect(Math.abs(a.y - b.y)).toBeGreaterThan(5);

    const hoverCopy = new TransformNode("copy",scene);
    hoverCopy.scaling.setAll(2);
    Object.assign(screen,{hoverId:ref,hoverCopy});
    expect(screen.getTutorialCardRect(ref)!.w).toBeGreaterThan(start.w * 1.5);
    root.setEnabled(false);
    Object.assign(screen,{hoverId:null,hoverCopy:null});
    expect(screen.getTutorialCardRect(ref)).toBeNull();
  } finally {scene.dispose();engine.dispose();}
});
