import { expect, it, vi } from "vitest";
import { MeshBuilder, NullEngine, Scene, TransformNode } from "@babylonjs/core";
import { TablePreviewScreen } from "./table-preview-screen";
import { createDemoState } from "./demo-state";

it("reuses settled transforms while refreshing eligibility, selection and hit testing", () => {
  const engine=new NullEngine(),scene=new Scene(engine);
  const screen=new TablePreviewScreen({clientWidth:1280,clientHeight:720} as HTMLCanvasElement,
    {onExit(){},onAccessibility(){},onContextLost(){}});
  const state=createDemoState([{id:"face",name:"Card"}]);
  const card=state.cards[0],root=new TransformNode(card.instanceId,scene);
  const edge=MeshBuilder.CreateBox("edge",{},scene),outline=MeshBuilder.CreatePlane("outline",{},scene);
  edge.parent=outline.parent=root;
  const resetRefreshCounter=vi.fn();
  Reflect.set(screen,"state",state);Reflect.set(screen,"shadowMap",{resetRefreshCounter});
  Reflect.get(screen,"nodes").set(card.instanceId,{root,edge,front:edge,back:edge,outline,pickable:[edge]});
  const pose={position:{x:1,y:0,z:0},rotation:{x:0,y:0,z:0},scale:1};
  const apply=(moving=false)=>Reflect.get(screen,"applyPose").call(screen,card.instanceId,pose,moving);
  try {
    apply();resetRefreshCounter.mockClear();
    const thaw=vi.spyOn(root,"unfreezeWorldMatrix"),freeze=vi.spyOn(root,"freezeWorldMatrix");
    const displayed=Reflect.get(screen,"displayed").get(card.instanceId);
    apply();expect(thaw).not.toHaveBeenCalled();expect(freeze).not.toHaveBeenCalled();
    expect(resetRefreshCounter).not.toHaveBeenCalled();
    expect(Reflect.get(screen,"displayed").get(card.instanceId)).toBe(displayed);
    Reflect.set(screen,"live",{legalCardRefs:new Set([card.instanceId]),targetCardRefs:new Set([card.instanceId]),
      decisionFocus:{refs:new Set([card.instanceId])}});
    apply();expect(outline.isEnabled()).toBe(true);expect(outline.scaling.x).toBe(1.06);
    expect(outline.isWorldMatrixFrozen).toBe(true);expect(edge.renderingGroupId).toBe(2);
    Reflect.set(screen,"live",{legalCardRefs:new Set(),targetCardRefs:new Set()});
    Reflect.set(screen,"state",{...state,selectedId:null,motion:{kind:"draw"}});
    apply();expect(outline.isEnabled()).toBe(false);expect(outline.scaling.x).toBe(1);
    expect(edge.isPickable).toBe(false);expect(resetRefreshCounter).not.toHaveBeenCalled();
    pose.position.x=2;apply();expect(resetRefreshCounter).toHaveBeenCalledTimes(1);
    pose.rotation.z=.2;apply();expect(resetRefreshCounter).toHaveBeenCalledTimes(2);
    pose.scale=1.2;apply();expect(resetRefreshCounter).toHaveBeenCalledTimes(3);
    apply(true);expect(root.isWorldMatrixFrozen).toBe(false);
    apply();expect(root.isWorldMatrixFrozen).toBe(true);
  } finally { scene.dispose();engine.dispose(); }
});
