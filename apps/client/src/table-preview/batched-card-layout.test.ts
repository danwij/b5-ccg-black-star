import { expect, it } from "vitest";
import { TablePreviewScreen } from "./table-preview-screen";
import { createDemoState } from "./demo-state";
import { createVisualCardPoseResolver, visualCardPose } from "./placement-geometry";
import { frameCamera } from "./poses";

it("shares normal card poses but refreshes layout after a new board or camera", () => {
  const state=createDemoState(Array.from({length:24},(_,i)=>({id:`face-${i}`,name:`Card ${i}`,primaryType:i%3?"Character":"Fleet"})),{presentField:true});
  const screen=new TablePreviewScreen({clientWidth:1280,clientHeight:720} as HTMLCanvasElement,{onExit(){},onAccessibility(){},onContextLost(){}});
  Reflect.set(screen,"state",state);
  Reflect.set(screen,"cameraFrame",frameCamera("medium",16/9));
  Reflect.set(screen,"targetPoses",()=>new Map());
  const pose=(id:string)=>Reflect.get(screen,"poseOf").call(screen,id);
  const host=state.cards[0],child=state.cards[1];
  for(const cards of [state.cards,state.cards.map(c=>c===child?{...c,attachedTo:host.instanceId,rotated:true}:c),
    state.cards.map(c=>c===host?{...c,rotated:true}:c),state.cards.filter(c=>c!==child)]) {
    Reflect.set(screen,"state",{...state,cards});
    for(const camera of [frameCamera("medium",16/9),frameCamera("high",.6)]) {
      Reflect.set(screen,"cameraFrame",camera);
      for(const card of cards)expect(pose(card.instanceId)).toEqual(visualCardPose({...state,cards},card.instanceId,camera));
      expect(pose(host.instanceId)).toBe(pose(host.instanceId));
    }
  }
  Reflect.set(screen,"state",{...state,inspectingId:host.instanceId});
  expect(pose(host.instanceId)).not.toEqual(visualCardPose(state,host.instanceId,Reflect.get(screen,"cameraFrame")));
  const resolve=createVisualCardPoseResolver(state.cards,frameCamera("medium",16/9));
  expect(resolve(child.instanceId)).toBe(resolve(child.instanceId));
});
