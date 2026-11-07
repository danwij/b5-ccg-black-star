import {createHash} from "node:crypto";
import {existsSync,readFileSync,readdirSync,mkdirSync,mkdtempSync,copyFileSync,writeFileSync,chmodSync,renameSync,rmSync,symlinkSync,realpathSync,statfsSync,rmdirSync,lstatSync,statSync} from "node:fs";
import {resolve,join,dirname,relative,isAbsolute,sep} from "node:path";

export const fileHash=path=>createHash("sha256").update(readFileSync(path)).digest("hex");
export function projectRoot(start){
 for(let current=realpathSync(start);;current=dirname(current)){
  const validation=join(current,"validation-workspace.json");
  if(existsSync(validation)){const origin=JSON.parse(readFileSync(validation,"utf8")).sourceRoot;if(resolve(origin)===current)throw new Error("Cyclic validation source root.");return projectRoot(origin);}
  const pkg=join(current,"package.json");
  if(existsSync(pkg)&&!existsSync(join(current,"frozen-run.json"))&&JSON.parse(readFileSync(pkg,"utf8")).workspaces)return current;
  if(dirname(current)===current)return resolve(start);
 }
}
export function verifyFrozenRun(directory){
 const manifest=JSON.parse(readFileSync(join(directory,"frozen-run.json"),"utf8"));
 if(manifest.schema!=="b5.frozen-run.v1"||manifest.node!==process.version)throw new Error("Snapshot schema or Node version changed.");
 for(const file of manifest.files){
  const path=resolve(directory,file.path),local=relative(resolve(directory),path);
  if(isAbsolute(local)||local===".."||local.startsWith(".."+sep))throw new Error("Unsafe frozen manifest path.");
  if(fileHash(path)!==file.hash)throw new Error("Frozen snapshot was modified: "+file.path);
 }
 if(manifest.storage?.schema==="b5.sealed-tree.v1"){
  const expected=new Set(manifest.files.map(f=>f.path.replaceAll("\\","/")));
  const base=realpathSync(directory);
  const walk=local=>{for(const entry of readdirSync(join(directory,local),{withFileTypes:true})){
   const path=join(local,entry.name),normalized=path.replaceAll("\\","/");
   if(entry.isSymbolicLink()||realpathSync(join(directory,path)).toLowerCase()!==join(base,path).toLowerCase())throw new Error("Unexpected link in sealed snapshot.");
   if(entry.isDirectory())walk(path);else if(normalized!=="frozen-run.json"&&!expected.delete(normalized))throw new Error("Unexpected snapshot file: "+normalized);
  }};walk("");
  if(expected.size)throw new Error("Sealed snapshot files are missing.");
 }
 return manifest;
}
export function collectTree(root,path,files,{tests=false,omit=[]}={}){
 for(const entry of readdirSync(join(root,path),{withFileTypes:true})){
  if([".vite",".vite-temp",".cache","__pycache__",...omit].includes(entry.name)||entry.name.startsWith(".env")||entry.name.endsWith(".pyc")||!tests&&entry.name.endsWith(".test.ts"))continue;
  const name=join(path,entry.name);
  if(entry.isSymbolicLink()||realpathSync(join(root,name)).toLowerCase()!==resolve(root,name).toLowerCase())throw new Error("Unexpected link in snapshot input: "+name);
  if(entry.isDirectory())collectTree(root,name,files,{tests,omit});
  else files.push({path:name,hash:fileHash(join(root,name)),bytes:readFileSync(join(root,name)).length});
 }
}
/** Whole sealed trees, never hardlinks to mutable workspace files. */
export function publishTree(root,files,kind,maxBytes=1024*1024*1024){
 const identity={format:"b5.sealed-tree.v1",kind,node:process.version,files:files.map(f=>[f.path.replaceAll("\\","/"),f.hash]).sort()};
 const key=createHash("sha256").update(JSON.stringify(identity)).digest("hex");
 const store=join(projectRoot(root),".b5-runtime-store",kind),target=join(store,key);
 const bytes=files.reduce((sum,f)=>sum+f.bytes,0);
 if(bytes>maxBytes)throw new Error("Snapshot disk budget exceeded.");
 if(existsSync(target)){verifyFrozenRun(target);return {target,key,bytes,reused:true};}
 const disk=statfsSync(root);
 if(disk.bavail*disk.bsize<bytes+4*1024*1024*1024)throw new Error("Less than 4 GiB would remain after freezing.");
 mkdirSync(store,{recursive:true});const staging=mkdtempSync(join(store,".pending-"));
 try{
  for(const file of files){const dest=join(staging,file.path);mkdirSync(dirname(dest),{recursive:true});copyFileSync(join(root,file.source??file.path),dest);}
  for(const file of files)if(fileHash(join(root,file.source??file.path))!==file.hash||fileHash(join(staging,file.path))!==file.hash)throw new Error("Source changed during freezing; use a fresh run.");
  writeFileSync(join(staging,"frozen-run.json"),JSON.stringify({schema:"b5.frozen-run.v1",sourceRoot:resolve(root),node:process.version,bytes,createdAt:new Date().toISOString(),storage:{schema:"b5.sealed-tree.v1",kind,key},files},null,2));
  const seal=directory=>{for(const entry of readdirSync(directory,{withFileTypes:true})){const path=join(directory,entry.name);entry.isDirectory()?seal(path):chmodSync(path,statSync(path).mode&0o111?0o555:0o444);}if(process.platform!=="win32")chmodSync(directory,0o555);};
  seal(staging);
  for(let attempt=0;;attempt++){
   try{renameSync(staging,target);break;}catch(error){
    if(existsSync(target)){verifyFrozenRun(target);break;}
    if(attempt>=40||!["EPERM","EACCES","EBUSY"].includes(error.code))throw error;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25);
   }
  }
  return {target,key,bytes,reused:false};
 }finally{
  // Only our unpublished staging directory can be removed, never a referenced tree.
  if(existsSync(staging)&&realpathSync(staging).toLowerCase()===resolve(staging).toLowerCase()&&relative(store,staging).startsWith(".pending-")&&dirname(staging)===store){
   const unlock=directory=>{chmodSync(directory,0o755);for(const entry of readdirSync(directory,{withFileTypes:true})){const path=join(directory,entry.name);entry.isDirectory()?unlock(path):chmodSync(path,0o644);}};
   unlock(staging);rmSync(staging,{recursive:true,force:true});
  }
 }
}
export function linkDirectory(target,destination){
 mkdirSync(dirname(destination),{recursive:true});
 for(let attempt=0;;attempt++){
  try{symlinkSync(resolve(target),destination,process.platform==="win32"?"junction":"dir");return;}
  catch(error){
   if(existsSync(destination)){
    if(realpathSync(destination)===realpathSync(target))return;
    // A failed Windows reparse-point operation can leave its own empty directory.
    if(attempt>0||error.code!=="EPERM"||!lstatSync(destination).isDirectory()||readdirSync(destination).length)throw error;
    rmdirSync(destination);
   }
   if(attempt>=40||!["EPERM","EACCES","EBUSY"].includes(error.code))throw error;
   Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25);
  }
 }
}
