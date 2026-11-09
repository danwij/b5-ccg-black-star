import {describe,it,expect} from "vitest";
import {NullEngine,Scene,ArcRotateCamera,Vector3,Matrix,MeshBuilder} from "@babylonjs/core";
import {TablePreviewScreen} from "./table-preview-screen";
import {createDemoState} from "./demo-state";
import {placementTargetGeometry,placementPose} from "./placement-geometry";
import {CARD_WIDTH,frameCamera} from "./poses";

describe("wide placement areas",()=>{
 it("uses broad bands on both sides without changing the final landing pose",()=>{
  const state=createDemoState(Array.from({length:8},(_,i)=>({id:`c${i}`,name:`Card ${i}`})));
  const source=state.cards.find(c=>c.zone==="hand")!,camera=frameCamera("medium",16/9);
  for(const seat of ["player","opponent"] as const){
   const target={id:"support",label:"Support",kind:"area" as const,seat};
   const before=placementPose(state,source,target,camera),area=placementTargetGeometry(state,source,target,camera);
   expect(area.width).toBeGreaterThan(CARD_WIDTH*6);
   expect(area.pose.position.z).toBe(before.position.z);
   expect(placementPose(state,source,target,camera)).toEqual(before);
  }
 });

 it.each(["low","medium","high"] as const)("accepts covered areas and keeps host choices precise at %s elevation",preset=>{
  const engine=new NullEngine({renderWidth:1000,renderHeight:600,textureSize:512,deterministicLockstep:false,lockstepMaxSteps:4}),scene=new Scene(engine);
  try{
   const frame=frameCamera(preset,1000/600),camera=new ArcRotateCamera("preview-camera",frame.alpha,frame.beta,frame.radius,new Vector3(frame.target.x,frame.target.y,frame.target.z),scene);
   scene.activeCamera=camera;
   const screen=new TablePreviewScreen({} as HTMLCanvasElement,{onExit(){},onAccessibility(){},onContextLost(){}});
   const state=createDemoState([]);state.selectedId="dragged";
   state.placement={sourceId:"dragged",preview:{targets:[{id:"support",kind:"area",label:"Support"}],reason:""}};
   Object.assign(screen,{state,scene,camera,live:{placements:new Map([["dragged",[{}]]])}});
   const plane=(id:string,width:number,y:number)=>{const mesh=MeshBuilder.CreatePlane(id,{width,height:2},scene);mesh.rotation.x=Math.PI/2;mesh.position.y=y;mesh.computeWorldMatrix(true);return mesh;};
   const area=plane("area",8,0),covered=plane("existing-card",1.5,0.2);
   area.metadata={destinationId:"support"};covered.metadata={cardId:"existing"};
   Reflect.get(screen,"destinations").set("support",{mesh:area});scene.render();
   const point=(x:number,y:number)=>Vector3.Project(new Vector3(x,y,0),Matrix.Identity(),scene.getTransformMatrix(),camera.viewport.toGlobal(1000,600));
   const pick=Reflect.get(screen,"pickDestination").bind(screen),overCard=point(0,.2),wide=point(3,0),outside=point(5,0);
   expect(pick(overCard.x,overCard.y)).toBe("support");
   expect(pick(wide.x,wide.y)).toBe("support");expect(pick(outside.x,outside.y)).toBeNull();
   state.placement.preview.targets=[{id:"existing",kind:"card",label:"Attach"}];
   Reflect.get(screen,"destinations").clear();Reflect.get(screen,"destinations").set("existing",{mesh:covered});
   expect(pick(overCard.x,overCard.y)).toBe("existing");expect(pick(wide.x,wide.y)).toBeNull();
   const blocker=plane("ineligible-card",1.5,.5);blocker.metadata={cardId:"ineligible"};scene.render();
   const blocked=point(0,.5);expect(pick(blocked.x,blocked.y)).toBeNull();
  }finally{scene.dispose();engine.dispose();}
 });
});
