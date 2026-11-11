import {InstancedMesh,Mesh,StandardMaterial,TransformNode,type AbstractMesh, type Scene} from "@babylonjs/core";
import {freezeStaticTableMaterial} from "./static-material";
import {SerializationHelper} from "@babylonjs/core/Misc/decorators.serialization";

/** Identical opaque card surfaces share instanced draws within each rendering layer. */
export class CardSurfaceBatches {
  private sources = new Map<string,{mesh:Mesh;base:StandardMaterial}>();
  constructor(private scene:Scene,private template:(kind:"edge"|"plane")=>Mesh) {}

  make(kind:"edge"|"back",name:string,material:StandardMaterial,group:number):InstancedMesh {
    const key=`${kind}:${group}`;
    let source=this.sources.get(key);
    if(!source){
      const mesh=new Mesh(`card-batch:${key}`,this.scene);
      this.template(kind==="edge"?"edge":"plane").geometry!.applyToMesh(mesh);
      // Keep the instanced shader variant separate from ordinary preview/hidden fronts.
      const name=`card-batch-material:${key}`;
      const shared=SerializationHelper.Instanciate(()=>new StandardMaterial(name,this.scene),material);
      shared.name=name;shared.id=name;material.stencil.copyTo(shared.stencil);
      mesh.material=freezeStaticTableMaterial(shared);
      mesh.renderingGroupId=group;mesh.isVisible=false;mesh.isPickable=false;
      source={mesh,base:material};this.sources.set(key,source);
    }
    const instance=source.mesh.createInstance(name);instance.isPickable=true;
    return instance;
  }

  group(mesh:AbstractMesh,group:number):AbstractMesh {
    if(!(mesh instanceof InstancedMesh)||mesh.renderingGroupId===group)return mesh;
    const entry=[...this.sources.values()].find(entry=>entry.mesh===mesh.sourceMesh)!;
    const kind=mesh.sourceMesh.name.startsWith("card-batch:edge:")?"edge":"back";
    const next=this.make(kind,mesh.name,entry.base,group);
    next.parent=mesh.parent;next.position.copyFrom(mesh.position);next.rotation.copyFrom(mesh.rotation);
    next.rotationQuaternion=mesh.rotationQuaternion?.clone()??null;next.scaling.copyFrom(mesh.scaling);
    next.metadata=mesh.metadata;next.isPickable=mesh.isPickable;next.isVisible=mesh.isVisible;
    next.setEnabled(mesh.isEnabled(false));
    mesh.dispose();return next;
  }

  /** Hover copies need an independent layer and full-resolution front material. */
  clone(root:TransformNode,name:string):TransformNode|null {
    const copy=root.clone(name,null,true);if(!copy)return null;
    for(const child of root.getChildMeshes(true)){
      const source=child instanceof InstancedMesh?child.sourceMesh:child as Mesh;
      const mesh=new Mesh(`${name}-${child.name}`,this.scene);source.geometry!.applyToMesh(mesh);
      mesh.parent=copy;mesh.position.copyFrom(child.position);mesh.rotation.copyFrom(child.rotation);
      mesh.rotationQuaternion=child.rotationQuaternion?.clone()??null;mesh.scaling.copyFrom(child.scaling);
      mesh.material=child instanceof InstancedMesh?[...this.sources.values()].find(entry=>entry.mesh===source)!.base:child.material;
      mesh.visibility=child.visibility;mesh.isVisible=child.isVisible;mesh.isPickable=false;
      mesh.setEnabled(child.isEnabled(false));
    }
    return copy;
  }

  dispose():void {
    for(const {mesh} of this.sources.values()){mesh.material?.dispose(false,false);mesh.dispose();}
    this.sources.clear();
  }
}
