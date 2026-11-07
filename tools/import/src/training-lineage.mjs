import {readFileSync,readdirSync} from "node:fs";
import {resolve,join,dirname} from "node:path";
import {createHash} from "node:crypto";

/** Retain every collection used by the previous model, including earlier rounds. */
export function trainingLineage(previous,config){
 const prior=resolve(previous),models=join(dirname(prior),"models");
 const files=readdirSync(models).filter(name=>name.endsWith("-xgboost.json"));
 if(files.length!==1)throw new Error("Expected one prior XGBoost model.");
 const modelPath=join(models,files[0]),model=JSON.parse(readFileSync(modelPath,"utf8"));
 const collections=[...new Map([prior,...(model.provenance?.collections??[]).map(c=>resolve(c.path))].map(path=>[process.platform==="win32"?path.toLowerCase():path,path])).values()];
 const seeds=new Set();let sourceHash;
 for(const path of collections){
  const bytes=readFileSync(join(path,"run.json"));
  if(createHash("sha256").update(bytes).digest("hex")!==readFileSync(join(path,"run.sha256"),"utf8"))throw new Error("Previous collection configuration changed.");
  const run=JSON.parse(bytes.toString());
  if(run.mode!=="collect"||sourceHash&&sourceHash!==run.sourceHash)throw new Error("Previous collections have incompatible runtimes.");
  sourceHash=run.sourceHash;
  for(const key of ["trainSeeds","validationSeeds","heldOutSeeds"])for(const seed of run.config[key]){
   if(seeds.has(seed))throw new Error("Previous collection seed groups overlap.");
   seeds.add(seed);
  }
 }
 for(const key of ["trainSeeds","validationSeeds","heldOutSeeds"])for(const seed of config[key]){
  if(seeds.has(seed))throw new Error("New training session must use fresh, disjoint seeds.");
  seeds.add(seed);
 }
 if(model.provenance?.sourceHash&&model.provenance.sourceHash!==sourceHash)throw new Error("Previous model and collection runtimes differ.");
 return {collections,modelPath,sourceHash};
}
