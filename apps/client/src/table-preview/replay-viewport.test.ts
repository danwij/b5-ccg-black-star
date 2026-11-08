import { expect, it } from "vitest";
import { ArcRotateCamera, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { TablePreviewScreen } from "./table-preview-screen";
import { replayTransportHeight } from "../replay-transport";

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
