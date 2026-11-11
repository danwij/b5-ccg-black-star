import {expect,it} from "vitest";
import {InstancedMesh,Mesh,MeshBuilder,NullEngine,Scene,StandardMaterial,TransformNode,Texture,Ray,Vector3} from "@babylonjs/core";
import {CardSurfaceBatches} from "./card-surface-batches";

it("shares surface geometry while keeping picking, transforms and draw layers independent",()=>{
 const engine=new NullEngine(),scene=new Scene(engine);
 try{
  const edge=MeshBuilder.CreateBox("edge",{},scene),plane=MeshBuilder.CreatePlane("plane",{},scene),material=new StandardMaterial("original",scene);
  const texture=new Texture(null,scene);material.diffuseTexture=material.emissiveTexture=texture;
  const textureCount=scene.textures.length;
  const batches=new CardSurfaceBatches(scene,kind=>kind==="edge"?edge:plane);
  const a=batches.make("edge","a",material,0),b=batches.make("edge","b",material,0);
  a.metadata={cardId:"a"};b.metadata={cardId:"b"};a.position.set(3,2,1);
  expect(a.sourceMesh).toBe(b.sourceMesh);expect(a.geometry).toBe(edge.geometry);expect(a.material).not.toBe(material);
  expect(a.sourceMesh.isVisible).toBe(false);expect(a.isVisible).toBe(true);expect(a.isPickable).toBe(true);
  expect((a.material as StandardMaterial).diffuseTexture).toBe(texture);expect(scene.textures).toHaveLength(textureCount);
  const moved=batches.group(a,2);expect(a.isDisposed()).toBe(true);expect(moved.renderingGroupId).toBe(2);
  expect(moved.position.asArray()).toEqual([3,2,1]);expect(moved.metadata).toEqual({cardId:"a"});expect(b.renderingGroupId).toBe(0);
  moved.computeWorldMatrix(true);
  expect(scene.pickWithRay(new Ray(new Vector3(3,2,-10),new Vector3(0,0,1)),mesh=>mesh.isPickable&&Boolean(mesh.metadata?.cardId))?.pickedMesh).toBe(moved);
  expect(b.geometry!.isDisposed()).toBe(false);moved.dispose();b.dispose();batches.dispose();expect(scene.materials).toContain(material);
 }finally{scene.dispose();engine.dispose();}
});

it("creates ordinary hover surfaces that can change layer and material independently",()=>{
 const engine=new NullEngine(),scene=new Scene(engine);
 try{
  const edge=MeshBuilder.CreateBox("edge",{},scene),plane=MeshBuilder.CreatePlane("plane",{},scene),material=new StandardMaterial("original",scene);
  const batches=new CardSurfaceBatches(scene,kind=>kind==="edge"?edge:plane),root=new TransformNode("card",scene);
  const back=batches.make("back","back",material,0);back.parent=root;back.rotation.x=-Math.PI/2;
  const copy=batches.clone(root,"preview")!,child=copy.getChildMeshes()[0];
  expect(child).toBeInstanceOf(Mesh);expect(child).not.toBeInstanceOf(InstancedMesh);expect(child.material).toBe(material);
  child.renderingGroupId=2;expect(child.renderingGroupId).toBe(2);expect(back.renderingGroupId).toBe(0);
  expect(child.rotation.asArray()).toEqual(back.rotation.asArray());copy.dispose();expect(back.geometry!.isDisposed()).toBe(false);
 }finally{scene.dispose();engine.dispose();}
});
