import { expect, it } from "vitest";
import { MeshBuilder, NullEngine, Ray, Scene, TransformNode, Vector3 } from "@babylonjs/core";
import { TablePreviewScreen } from "./table-preview-screen";
import { createDemoState } from "./demo-state";

it("thaws moving cards and freezes settled poses with up-to-date picking bounds", () => {
  const engine=new NullEngine(),scene=new Scene(engine);
  const screen=new TablePreviewScreen({clientWidth:1280,clientHeight:720} as HTMLCanvasElement,
    {onExit(){},onAccessibility(){},onContextLost(){}});
  const state=createDemoState(Array.from({length:8},(_,i)=>({id:`face-${i}`,name:`Card ${i}`})));
  const card=state.cards.find(c=>c.zone==="table")!,root=new TransformNode(card.instanceId,scene);
  const edge=MeshBuilder.CreateBox("edge",{},scene),outline=MeshBuilder.CreatePlane("outline",{},scene);
  edge.parent=outline.parent=root;edge.metadata={cardId:card.instanceId};
  Reflect.set(screen,"state",state);Reflect.set(screen,"scene",scene);
  Reflect.get(screen,"nodes").set(card.instanceId,{root,edge,front:edge,back:edge,outline,pickable:[edge]});
  const apply=(x:number,moving=false)=>Reflect.get(screen,"applyPose").call(screen,card.instanceId,
    {position:{x,y:0,z:0},rotation:{x:0,y:0,z:0}},moving);
  const pick=(x:number)=>{scene.incrementRenderId();return scene.pickWithRay(new Ray(new Vector3(x,5,0),new Vector3(0,-1,0)),m=>m===edge)?.pickedMesh;};
  try{
    apply(0);expect(root.isWorldMatrixFrozen&&edge.isWorldMatrixFrozen).toBe(true);
    apply(2,true);expect(root.isWorldMatrixFrozen||edge.isWorldMatrixFrozen).toBe(false);
    expect(pick(2)).toBe(edge);expect(pick(0)).toBeNull();
    apply(3);expect(root.isWorldMatrixFrozen&&edge.isWorldMatrixFrozen).toBe(true);
    expect(pick(3)).toBe(edge);expect(pick(2)).toBeNull();
    Reflect.set(screen,"previewStyle","side");Reflect.set(screen,"hoverId",card.instanceId);
    apply(3);expect(root.isWorldMatrixFrozen).toBe(true);expect(outline.isWorldMatrixFrozen).toBe(false);
    Reflect.get(screen,"pulsePreviewBorder").call(screen,250);expect(outline.isWorldMatrixFrozen).toBe(false);
    Reflect.set(screen,"hoverId",null);apply(3);expect(outline.isWorldMatrixFrozen).toBe(true);
  }finally{scene.dispose();engine.dispose();}
});
