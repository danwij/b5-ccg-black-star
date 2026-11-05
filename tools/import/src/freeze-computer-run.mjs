import {createHash} from "node:crypto";
import {existsSync,readdirSync,readFileSync,mkdirSync,copyFileSync,writeFileSync,statfsSync} from "node:fs";
import {resolve,join,dirname,relative} from "node:path";
import {fileURLToPath} from "node:url";

const sha=path=>createHash("sha256").update(readFileSync(path)).digest("hex");
/** Copies installed dependencies too: workspace edits and npm installs cannot affect a run. */
export function freezeComputerRun(root,destination,maxBytes=1024*1024*1024,entries=["tsx","@b5/engine-kernel","@b5/card-catalog","@b5/rules-original"]){
 root=resolve(root);destination=resolve(destination);
 if(root===destination)throw new Error("Snapshot must have its own directory.");
 const manifestPath=join(destination,"frozen-run.json");
 if(existsSync(destination)){
  if(!existsSync(manifestPath))throw new Error("Incomplete snapshot: choose a new destination.");
  const manifest=JSON.parse(readFileSync(manifestPath,"utf8"));
  if(manifest.schema!=="b5.frozen-run.v1"||manifest.node!==process.version)throw new Error("Snapshot schema or Node version changed.");
  for(const file of manifest.files)if(sha(join(destination,file.path))!==file.hash)throw new Error("Frozen snapshot was modified: "+file.path);
  return destination;
 }
 const files=[];
 const visit=path=>{
  for(const e of readdirSync(join(root,path),{withFileTypes:true})){
   if([".bin",".vite",".cache"].includes(e.name)||(e.name==="dist"&&!path.startsWith("node_modules"))||e.name.endsWith(".test.ts")||path==="node_modules"&&e.name==="@b5")continue;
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
 const bytes=files.reduce((sum,f)=>sum+f.bytes,0),disk=statfsSync(root);
 if(bytes>maxBytes||disk.bavail*disk.bsize<bytes+4*1024*1024*1024)throw new Error("Snapshot disk budget exceeded or less than 4 GiB would remain.");
 mkdirSync(destination,{recursive:true});
 for(const file of files){const target=join(destination,file.path);mkdirSync(dirname(target),{recursive:true});copyFileSync(join(root,file.source??file.path),target);}
 // Verify both sides after copying so simultaneous development cannot produce a mixed snapshot.
 for(const file of files)if(sha(join(root,file.source??file.path))!==file.hash||sha(join(destination,file.path))!==file.hash)throw new Error("Source changed during freezing; choose a new snapshot destination.");
 writeFileSync(manifestPath,JSON.stringify({schema:"b5.frozen-run.v1",sourceRoot:root,node:process.version,bytes:files.reduce((sum,f)=>sum+f.bytes,0),createdAt:new Date().toISOString(),files},null,2));
 return destination;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))console.log(freezeComputerRun(process.cwd(),process.argv[2]));
