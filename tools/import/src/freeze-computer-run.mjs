import { realpathSync as cliRealpath } from "node:fs";
import {createHash} from "node:crypto";
import {existsSync,readdirSync,readFileSync,mkdirSync,copyFileSync,writeFileSync} from "node:fs";
import {resolve,join,dirname,relative} from "node:path";
import {fileURLToPath} from "node:url";
import {publishTree,verifyFrozenRun,linkDirectory} from "./experiment-storage.mjs";

const sha=path=>createHash("sha256").update(readFileSync(path)).digest("hex");
/** Copies installed dependencies too: workspace edits and npm installs cannot affect a run. */
export function freezeComputerRun(root,destination,maxBytes=1024*1024*1024,entries=["tsx","@b5/engine-kernel","@b5/card-catalog","@b5/rules-original"]){
 root=resolve(root);destination=resolve(destination);
 if(root===destination)throw new Error("Snapshot must have its own directory.");
 const manifestPath=join(destination,"frozen-run.json");
 if(existsSync(destination)){
  if(!existsSync(manifestPath))throw new Error("Incomplete snapshot: choose a new destination.");
  verifyFrozenRun(destination);
  if(existsSync(destination+".storage.json")){
   const reference=JSON.parse(readFileSync(destination+".storage.json","utf8"));
   if(reference.schema!=="b5.runtime-reference.v1"||reference.manifestSha256!==sha(manifestPath))throw new Error("Frozen runtime reference changed.");
   if(existsSync(destination+".manifest.json")&&sha(destination+".manifest.json")!==reference.manifestSha256)throw new Error("Per-run frozen manifest changed.");
  }
  return destination;
 }
 const files=[];
 const visit=path=>{
  for(const e of readdirSync(join(root,path),{withFileTypes:true})){
   if([".bin",".vite",".vite-temp",".cache","__pycache__"].includes(e.name)||e.name.endsWith(".pyc")||(e.name==="dist"&&!path.startsWith("node_modules"))||e.name.endsWith(".test.ts")||path==="node_modules"&&e.name==="@b5")continue;
   const name=join(path,e.name);
   if(e.isSymbolicLink())throw new Error("Unexpected link in snapshot input: "+name);
   if(e.isDirectory())visit(name);else files.push({path:name,hash:sha(join(root,name)),bytes:readFileSync(join(root,name)).length});
  }
 };
 const dependencies=new Set();
 const dependency=(name,from=root,optional=false)=>{
  let folder;
  if(name.startsWith("@b5/"))folder=join(root,"packages",name.slice(4));
  else{
   let current=from;
   while(current.startsWith(root)){
    const attempt=join(current,"node_modules",name);
    if(existsSync(join(attempt,"package.json"))){folder=attempt;break;}
    if(current===root)break;current=dirname(current);
   }
  }
  if(!folder||!existsSync(join(folder,"package.json"))){if(optional)return;throw new Error("Missing runtime dependency: "+name);}
  if(dependencies.has(folder))return;dependencies.add(folder);
  visit(relative(root,folder));
  const pkg=JSON.parse(readFileSync(join(folder,"package.json"),"utf8"));
  for(const dep of Object.keys(pkg.dependencies??{}))dependency(dep,folder,Boolean(pkg.optionalDependencies?.[dep]));
  for(const dep of Object.keys(pkg.optionalDependencies??{}))dependency(dep,folder,true);
 };
 for(const entry of entries)dependency(entry);
 for(const path of ["tools/import/src","tools/default-decks"])visit(path);
 for(const path of ["package.json","package-lock.json","tsconfig.json","tsconfig.base.json"])files.push({path,hash:sha(join(root,path)),bytes:readFileSync(join(root,path)).length});
 // Materialize only runtime workspace packages, with no links to the editable checkout.
 const aliases=[];
 for(const folder of dependencies){
  const prefix=relative(root,folder);
  if(!prefix.replaceAll("\\","/").startsWith("packages/"))continue;
  const name=JSON.parse(readFileSync(join(folder,"package.json"),"utf8")).name;
  for(const file of files.filter(f=>f.path.startsWith(prefix+"/")||f.path.startsWith(prefix+"\\"))){
   aliases.push({...file,path:join("node_modules",name,file.path.slice(prefix.length+1)),source:file.path});
  }
 }
 files.push(...aliases);
 const storage=publishTree(root,files,"runtimes",maxBytes);
 linkDirectory(storage.target,destination);
 writeFileSync(destination+".manifest.json",readFileSync(manifestPath));
 writeFileSync(destination+".storage.json",JSON.stringify({schema:"b5.runtime-reference.v1",key:storage.key,target:storage.target,manifestSha256:sha(manifestPath),logicalBytes:storage.bytes,reused:storage.reused},null,2)+"\n");
 return destination;
}
/** Portable private copy: preserve exact manifest bytes and source hashes. */
export function exportFrozenRun(source,destination){
 source=resolve(source);destination=resolve(destination);
 const manifest=verifyFrozenRun(source);
 if(existsSync(destination))throw new Error("Export requires a fresh directory.");
 mkdirSync(destination,{recursive:true});
 for(const file of manifest.files){const path=join(destination,file.path);mkdirSync(dirname(path),{recursive:true});copyFileSync(join(source,file.path),path);}
 copyFileSync(join(source,"frozen-run.json"),join(destination,"frozen-run.json"));
 verifyFrozenRun(destination);return destination;
}
if(process.argv[1]&&cliRealpath(resolve(process.argv[1])) === cliRealpath(fileURLToPath(import.meta.url)))console.log(process.argv[2]==="--export"?exportFrozenRun(process.argv[3],process.argv[4]):freezeComputerRun(process.cwd(),process.argv[2]));
