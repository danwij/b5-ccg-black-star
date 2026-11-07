import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";
import {createHash} from "node:crypto";
import {trainingLineage} from "./training-lineage.mjs";

test("retains all preceding rounds and rejects reused seeds or modified lineage",()=>{
 const root=mkdtempSync(join(process.cwd(),".b5-lineage-test-"));
 try{
  const make=(id,start)=>{
   const collection=join(root,id,"collection");mkdirSync(collection,{recursive:true});mkdirSync(join(root,id,"models"));
   const run={mode:"collect",sourceHash:"frozen",config:{trainSeeds:[start],validationSeeds:[start+1],heldOutSeeds:[start+2]}};
   const bytes=JSON.stringify(run);writeFileSync(join(collection,"run.json"),bytes);writeFileSync(join(collection,"run.sha256"),createHash("sha256").update(bytes).digest("hex"));return collection;
  };
  const first=make("first",1),second=make("second",4);
  writeFileSync(join(root,"second/models/v2-xgboost.json"),JSON.stringify({provenance:{sourceHash:"frozen",collections:[{path:second},{path:first}]}}));
  const fresh={trainSeeds:[7],validationSeeds:[8],heldOutSeeds:[9]};
  assert.deepEqual(trainingLineage(second,fresh).collections,[second,first]);
  assert.throws(()=>trainingLineage(second,{...fresh,heldOutSeeds:[3]}),/fresh/);
  writeFileSync(join(first,"run.json"),"changed");
  assert.throws(()=>trainingLineage(second,fresh),/configuration changed/);
 }finally{assert.ok(resolve(root).startsWith(resolve(process.cwd())+"\\")||resolve(root).startsWith(resolve(process.cwd())+"/"));rmSync(root,{recursive:true,force:true});}
});
