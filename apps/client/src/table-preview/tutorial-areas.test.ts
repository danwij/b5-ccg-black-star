import { expect, it, vi } from "vitest";
import { ArcRotateCamera, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { TablePreviewScreen } from "./table-preview-screen";
import { frameCamera } from "./poses";
import { visibleTutorialTargets } from "../tutorial-highlight";
import { createTutorialEngine, tutorialObservation } from "../../../../tools/server-data/tutorial";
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
  const {engine: tutorial} = createTutorialEngine();
  const state = matchPresentation(tutorialObservation(tutorial,"seat-1"),[]).state;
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
