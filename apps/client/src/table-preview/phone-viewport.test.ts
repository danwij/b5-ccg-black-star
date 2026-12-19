import { expect, it } from "vitest";
import { ArcRotateCamera, FreeCamera, MeshBuilder, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { Rectangle, Control, TextBlock } from "@babylonjs/gui";
import { createDemoState } from "./demo-state";
import { TablePreviewScreen } from "./table-preview-screen";
import { pickCardMesh } from "./card-picking";

it("renders phone GUI in its own full viewport and restores the desktop single camera", () => {
  const engine=new NullEngine(), scene=new Scene(engine);
  const camera=new ArcRotateCamera("preview-camera",-Math.PI/2,Math.PI/2,5,Vector3.Zero(),scene);
  const canvas={clientWidth:390,clientHeight:844};
  const view=new TablePreviewScreen(canvas as HTMLCanvasElement,{onExit(){},onAccessibility(){},onContextLost(){}});
  const layer={layerMask:0x0fffffff}; Object.assign(view,{scene,camera,ui:{layer}});
  try {
    Reflect.get(view,"applyViewport").call(view);
    expect(camera.viewport.height).toBeCloseTo(704/844);
    const gui=scene.activeCameras![1]; expect(gui.viewport.height).toBe(1); expect(gui.viewport.y).toBe(0);
    expect(gui.layerMask).toBe(layer.layerMask); expect(camera.layerMask & layer.layerMask).toBe(0);
    expect(scene.cameraToUseForPointers).toBe(gui);
    canvas.clientWidth=1280; canvas.clientHeight=800;
    Reflect.get(view,"applyViewport").call(view);
    expect(scene.activeCameras).toBeNull(); expect(scene.activeCamera).toBe(camera);
    expect(scene.cameraToUseForPointers).toBeNull(); expect(camera.viewport.height).toBe(1);
    expect(layer.layerMask).toBe(0x0fffffff);
  } finally {scene.dispose();engine.dispose();}
});
it("picks actual board cards even after the GUI camera becomes active", () => {
  const engine=new NullEngine({renderWidth:400,renderHeight:800,textureSize:512,deterministicLockstep:false,lockstepMaxSteps:4}), scene=new Scene(engine);
  try {
    const board=new ArcRotateCamera("preview-camera",-Math.PI/2,Math.PI/2,5,Vector3.Zero(),scene);
    board.viewport.y=0.5; board.viewport.height=0.5;
    const card=MeshBuilder.CreatePlane("card",{size:2},scene); card.metadata={cardId:"visible"};
    card.computeWorldMatrix(true); board.getViewMatrix(); board.getProjectionMatrix(true);
    scene.activeCamera=new FreeCamera("phone-gui-camera",new Vector3(100,100,100),scene);
    expect(pickCardMesh(scene,200,200)).toBe(card);
    expect(pickCardMesh(scene,200,600)).toBeNull();
  } finally {scene.dispose();engine.dispose();}
});

it("places phone target labels inside the board viewport after unlinking from the GUI camera", () => {
  const engine=new NullEngine({renderWidth:390,renderHeight:844,textureSize:512,deterministicLockstep:false,lockstepMaxSteps:4}),scene=new Scene(engine);
  try {
    const camera=new ArcRotateCamera("preview-camera",-Math.PI/2,Math.PI/3,5,Vector3.Zero(),scene);
    const view=new TablePreviewScreen({clientWidth:390,clientHeight:844} as HTMLCanvasElement,{onExit(){},onAccessibility(){},onContextLost(){}});
    Object.assign(view,{camera,scene,state:createDemoState([]),ui:{layer:{layerMask:0}}});
    Reflect.get(view,"applyViewport").call(view);
    const mesh=MeshBuilder.CreatePlane("target",{size:1},scene); mesh.computeWorldMatrix(true);
    const label=new Rectangle(); label.width="180px"; label.height="44px";
    Reflect.get(view,"destinations").set("target",{mesh,label});
    Reflect.get(view,"paintDestinations").call(view);
    expect(label.horizontalAlignment).toBe(Control.HORIZONTAL_ALIGNMENT_LEFT);
    expect(label.verticalAlignment).toBe(Control.VERTICAL_ALIGNMENT_TOP);
    expect(label.leftInPixels).toBeCloseTo(55); expect(label.topInPixels).toBeGreaterThan(88);
    expect(label.topInPixels+44).toBeLessThan(792); expect(label.notRenderable).toBe(false);
    for (const x of [-10,10]) {
      mesh.position.x=x; mesh.computeWorldMatrix(true);
      Reflect.get(view,"paintDestinations").call(view);
      expect(label.leftInPixels).toBeGreaterThanOrEqual(12);
      expect(label.leftInPixels+label.widthInPixels).toBeLessThanOrEqual(378);
      expect(label.isPointerBlocker).toBe(true);
    }
    const text=new TextBlock("label-text","Sponsor A Rising Power for 0 influence. Sponsor rotates."); label.addControl(text);
    Reflect.get(view,"paintDestinations").call(view);
    expect(label.heightInPixels).toBeGreaterThan(44);
    Object.assign(Reflect.get(view,"canvas"),{clientWidth:1280,clientHeight:800});
    Reflect.get(view,"paintDestinations").call(view);
    // On a desktop the label is wider and still as tall as its sentence needs: two lines here, never cut off.
    expect(label.widthInPixels).toBe(260); expect(label.heightInPixels).toBe(48);
    expect(label.isPointerBlocker).toBe(false); expect(text.paddingLeftInPixels).toBe(8);
    text.text = "✓ Sponsor First Battle Fleet for 8 influence. Sponsor rotates. Your ambassador must be ready.";
    Reflect.get(view,"paintDestinations").call(view);
    expect(label.heightInPixels).toBe(66); expect(label.linkOffsetYInPixels).toBe(-73);
    label.dispose();
  } finally {scene.dispose();engine.dispose();}
});

it("refreshes accessible controls when resizing between desktop and phone", () => {
  const canvas={clientWidth:1280,clientHeight:800}; const handControls:boolean[]=[];
  const view=new TablePreviewScreen(canvas as HTMLCanvasElement,{onExit(){},onAccessibility(){handControls.push(view.getActions().some(action=>action.id==="hand"));},onContextLost(){}});
  Object.assign(view,{engine:{resize(){},getHardwareScalingLevel:()=>1,setHardwareScalingLevel(){}},state:createDemoState([]),fitControlPanel(){},layoutTransport(){},dismissHover(){},applyCamera(){},snapAll(){},syncView(){}});
  view.resize(1280,800); canvas.clientWidth=390; canvas.clientHeight=844; view.resize(390,844);
  canvas.clientWidth=1280; canvas.clientHeight=800; view.resize(1280,800);
  expect(handControls).toEqual([false,true,false]);
});
