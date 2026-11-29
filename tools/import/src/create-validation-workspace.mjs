import { realpathSync as cliRealpath } from "node:fs";
import {existsSync,readdirSync,readFileSync,mkdirSync,copyFileSync,writeFileSync,chmodSync,readlinkSync,symlinkSync} from "node:fs";
import {resolve,join,dirname,relative,isAbsolute,sep} from "node:path";
import {fileURLToPath} from "node:url";
import {collectTree,fileHash,publishTree,verifyFrozenRun,linkDirectory} from "./experiment-storage.mjs";

/** Editable source, sealed shared third-party packages, no historical output or live DBs. */
export function createValidationWorkspace(root,destination,{assets=false}={}){
 root=resolve(root);destination=resolve(destination);
 if(existsSync(destination))throw new Error("Validation workspace requires a fresh directory.");
 const dependencies=[],moduleBases=["node_modules"];
 for(const family of ["apps","packages","tools"])if(existsSync(join(root,family)))for(const folder of readdirSync(join(root,family),{withFileTypes:true}))if(folder.isDirectory()&&existsSync(join(root,family,folder.name,"node_modules")))moduleBases.push(join(family,folder.name,"node_modules"));
 for(const base of moduleBases)for(const entry of readdirSync(join(root,base),{withFileTypes:true})){
  if(["@b5",".bin",".vite",".vite-temp",".cache"].includes(entry.name))continue;
  if(entry.isDirectory())collectTree(root,join(base,entry.name),dependencies,{tests:true});
  else if(entry.isSymbolicLink())throw new Error("Unexpected installed dependency link.");
  else dependencies.push({path:join(base,entry.name),hash:fileHash(join(root,base,entry.name)),bytes:readFileSync(join(root,base,entry.name)).length});
 }
 const storage=publishTree(root,dependencies,"validation-dependencies");
 const files=[];
 for(const path of ["apps","packages","docs","tools/import/src","tools/default-decks","tools/testing","tools/kernel-parity",...(assets?["card_images","graphics","rule_books"]:[])]){
  if(existsSync(join(root,path)))collectTree(root,path,files,{tests:true,omit:["node_modules","dist","coverage",".test-results","out"]});
 }
 for(const folder of ["","tools/import"]){
  for(const entry of readdirSync(join(root,folder),{withFileTypes:true})){
   if(folder===""&&!["package.json","package-lock.json","tsconfig.json","tsconfig.base.json","vitest.config.ts","AGENTS.md",".gitignore"].includes(entry.name))continue;
   if(!entry.isFile()||entry.name.endsWith(".log")||entry.name.endsWith(".sqlite")||entry.name.endsWith(".sqlite-wal")||entry.name.endsWith(".sqlite-shm"))continue;
   const path=join(folder,entry.name);files.push({path,hash:fileHash(join(root,path)),bytes:readFileSync(join(root,path)).length});
  }
 }
 // These small catalog/deck inputs are required by the existing deck-library tests.
 for(const path of ["data.sqlite","default-decks.sqlite"]){
  if(!existsSync(join(root,path)))continue;
  if(existsSync(join(root,path+"-wal"))&&readFileSync(join(root,path+"-wal")).length)throw new Error("Checkpoint SQLite input before making a validation workspace: "+path);
  files.push({path,hash:fileHash(join(root,path)),bytes:readFileSync(join(root,path)).length});
 }
 mkdirSync(destination,{recursive:true});
 for(const file of files){const target=join(destination,file.path);mkdirSync(dirname(target),{recursive:true});copyFileSync(join(root,file.path),target);chmodSync(target,0o644);}
 for(const base of moduleBases){
 mkdirSync(join(destination,base),{recursive:true});
 const frozenBase=join(storage.target,base);
 for(const entry of existsSync(frozenBase)?readdirSync(frozenBase,{withFileTypes:true}):[]){
  const source=join(storage.target,base,entry.name),target=join(destination,base,entry.name);
  entry.isDirectory()?linkDirectory(source,target):copyFileSync(source,target);
 }
 if(existsSync(join(root,base,".bin"))){
  mkdirSync(join(destination,base,".bin"));
  for(const entry of readdirSync(join(root,base,".bin"),{withFileTypes:true})){
   const source=join(root,base,".bin",entry.name),target=join(destination,base,".bin",entry.name);
   if(entry.isSymbolicLink()){
    const link=readlinkSync(source),local=relative(join(root,base),resolve(dirname(source),link));
    if(isAbsolute(link)||isAbsolute(local)||local.startsWith(".."+sep))throw new Error("Unexpected executable link.");
    symlinkSync(link,target);
   }else{copyFileSync(source,target);chmodSync(target,0o755);}
  }
 }
 }
 for(const family of ["packages","apps","tools"])if(existsSync(join(destination,family)))for(const entry of readdirSync(join(destination,family),{withFileTypes:true})){
  const folder=join(destination,family,entry.name),pkg=join(folder,"package.json");
  if(entry.isDirectory()&&existsSync(pkg)){
   const name=JSON.parse(readFileSync(pkg,"utf8")).name;
   if(typeof name==="string"&&name.startsWith("@b5/"))linkDirectory(folder,join(destination,"node_modules",name));
  }
 }
 for(const file of files)if(fileHash(join(root,file.path))!==file.hash||fileHash(join(destination,file.path))!==file.hash)throw new Error("Source changed while creating validation workspace.");
 const manifest={schema:"b5.validation-workspace.v1",node:process.version,sourceRoot:root,createdAt:new Date().toISOString(),
  dependencies:{...storage,manifestSha256:fileHash(join(storage.target,"frozen-run.json"))},
  copiedSourceBytes:files.reduce((sum,f)=>sum+f.bytes,0),files,assets,
  excluded:["tools/import/out",".b5-experiments",".test-results","replays.sqlite","matches.sqlite","data/computer-players","dependency caches"]};
 writeFileSync(join(destination,"validation-workspace.json"),JSON.stringify(manifest,null,2)+"\n");
 return manifest;
}
export function verifyValidationDependencies(directory){
 const manifest=JSON.parse(readFileSync(join(directory,"validation-workspace.json"),"utf8"));
 if(manifest.schema!=="b5.validation-workspace.v1"||manifest.node!==process.version)throw new Error("Validation workspace schema or Node changed.");
 if(fileHash(join(manifest.dependencies.target,"frozen-run.json"))!==manifest.dependencies.manifestSha256)throw new Error("Dependency manifest changed.");
 verifyFrozenRun(manifest.dependencies.target);
 return manifest;
}
if(process.argv[1]&&cliRealpath(resolve(process.argv[1])) === cliRealpath(fileURLToPath(import.meta.url))){
 if(process.argv[2]==="--verify")console.log(JSON.stringify(verifyValidationDependencies(resolve(process.argv[3])).dependencies));
 else {const result=createValidationWorkspace(process.cwd(),process.argv[2],{assets:process.argv.includes("--assets")});console.log(JSON.stringify({destination:resolve(process.argv[2]),copiedSourceBytes:result.copiedSourceBytes,dependencies:result.dependencies,assets:result.assets}));}
}
