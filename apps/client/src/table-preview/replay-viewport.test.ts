import { expect, it, vi } from "vitest";
import { ArcRotateCamera, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { TablePreviewScreen } from "./table-preview-screen";
import { layoutReplayTransport, REPLAY_HEADER_HEIGHT, replayTransportHeight } from "../replay-transport";

it.each([[320,568],[568,320],[768,1024],[1024,768],[1280,800]])("keeps replay GUI picking at full viewport size at %sx%s",(width,height)=>{
  const engine=new NullEngine(),scene=new Scene(engine);
  const camera=new ArcRotateCamera("board",0,1,10,Vector3.Zero(),scene);
  const canvas={clientWidth:width,clientHeight:height} as HTMLCanvasElement;
  const view=new TablePreviewScreen(canvas,{onExit(){},onAccessibility(){},onContextLost(){}});
  Object.assign(view,{scene,camera,ui:{layer:{layerMask:0}},live:{transport:{sequence:6}}});
  try {
    Reflect.get(view,"applyViewport").call(view);
    const gui=Reflect.get(view,"guiCamera");
    expect(scene.activeCameras).toHaveLength(2);expect(scene.activeCameras?.[0]).toBe(camera);expect(scene.activeCameras?.[1]).toBe(gui);
    expect(scene.cameraToUseForPointers).toBe(gui);
    expect(gui.viewport).toMatchObject({x:0,y:0,width:1,height:1});
    expect(Reflect.get(view,"pointerInTransport").call(view,height-replayTransportHeight(width),height)).toBe(true);
    expect(Reflect.get(view,"pointerInTransport").call(view,height-replayTransportHeight(width)-1,height)).toBe(false);
    const actions=vi.fn(),controls: Array<import("@babylonjs/gui").Control>=[];
    Reflect.get(view,"live").onAction=actions;
    Reflect.get(view,"buildReplayTransport").call(view,{addControl(control:import("@babylonjs/gui").Control){controls.push(control);}});
    expect(Reflect.get(view,"overControls").call(view,20,20)).toBe(true);
    const back=Reflect.get(view,"transportBack"),rect=layoutReplayTransport(width,height).back;
    expect([back.leftInPixels,back.topInPixels,back.widthInPixels,back.heightInPixels]).toEqual([rect.x,rect.y,rect.w,rect.h]);
    back.onPointerClickObservable.notifyObservers({});expect(actions).toHaveBeenCalledExactlyOnceWith("archive");
    const perspective=Reflect.get(view,"transportPerspective"),perspectiveRect=layoutReplayTransport(width,height).perspective;
    expect([perspective.leftInPixels,perspective.topInPixels,perspective.widthInPixels,perspective.heightInPixels]).toEqual([perspectiveRect.x,perspectiveRect.y,perspectiveRect.w,perspectiveRect.h]);
    expect(Reflect.get(view,"overControls").call(view,perspectiveRect.x+4,perspectiveRect.y+4)).toBe(true);
    actions.mockClear();perspective.onPointerClickObservable.notifyObservers({});expect(actions).toHaveBeenCalledExactlyOnceWith("perspective");
    view.focusAction("perspective");expect(perspective.thickness).toBe(3);
    const exportButton=Reflect.get(view,"transportExport"),exportRect=layoutReplayTransport(width,height).export;
    expect([exportButton.leftInPixels,exportButton.topInPixels,exportButton.widthInPixels,exportButton.heightInPixels]).toEqual([exportRect.x,exportRect.y,exportRect.w,exportRect.h]);
    expect(Reflect.get(view,"overControls").call(view,exportRect.x+4,exportRect.y+4)).toBe(true);
    actions.mockClear();exportButton.onPointerClickObservable.notifyObservers({});expect(actions).toHaveBeenCalledExactlyOnceWith("export");
    view.focusAction("export");expect(exportButton.thickness).toBe(3);
    view.focusAction("archive");expect(back.thickness).toBe(3);
    view.focusAction(null);expect(back.thickness).toBe(1);
    if(width<900) expect(Reflect.get(view,"resourceHud").call(view).height).toBeGreaterThanOrEqual(REPLAY_HEADER_HEIGHT);
    for(const control of controls)control.dispose();
    const layout=Reflect.get(view,"chromeLayout").call(view);expect(layout.panel.y+layout.panel.h).toBe(height-replayTransportHeight(width));
    if(width>=900){
      expect(camera.viewport.y).toBeCloseTo(100/height);
      Reflect.set(view,"live",{});Reflect.get(view,"applyViewport").call(view);
      expect(scene.activeCameras).toBeNull();expect(scene.cameraToUseForPointers).toBeNull();
      expect(camera.viewport).toMatchObject({x:0,y:0,width:1,height:1});
      expect(Reflect.get(view,"chromeLayout").call(view).panel).toEqual({x:-280,y:0,w:280,h:height});
    }
  } finally {scene.dispose();engine.dispose();}
});
