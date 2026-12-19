// Experiment storage cleanup: plan first (read-only), then apply only reviewed classes from that plan.
// Protocol and classes: docs/experiment-storage-cleanup.md.
//
//   node tools/import/src/experiment-cleanup.mjs plan [--keep-days 3] [--workspace-days 14]
//   node tools/import/src/experiment-cleanup.mjs apply <plan.json> --classes build-cache,installed-deps
//   node tools/import/src/experiment-cleanup.mjs builds [--hours 24] [--apply]   (quick: only crate build folders, all worktrees)
//
// Links (junctions, symlinks) are never followed: they are measured as zero bytes and removing one
// removes only the link. Frozen snapshots, results and evidence are never candidates.
import {createHash} from "node:crypto";
import {existsSync,readFileSync,readdirSync,mkdirSync,writeFileSync,appendFileSync,lstatSync,renameSync,readlinkSync,rmdirSync,unlinkSync,chmodSync,openSync,readSync,closeSync} from "node:fs";
import {resolve,join,relative,dirname,sep,isAbsolute} from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {projectRoot} from "./experiment-storage.mjs";

const DAY=86400000;
const CACHE_NAMES=new Set([".vite",".vite-temp","__pycache__",".pytest_cache",".turbo",".parcel-cache",".eslintcache"]);
const ASSET_NAMES=["card_images","graphics","rule_books"];
const STRAY=/^\.b5-[a-z-]+-test-[A-Za-z0-9]{6}$/;
export const CLASSES={
 "build-cache":"Cargo build directories of any name (CACHEDIR.TAG with the cache-tag signature) and tool caches; rebuilt on demand.",
 "shadow-catalog":"Shadow-run catalogs/*.json that no case file in the same run cites (the harness wrote every registered catalog).",
 "installed-deps":"Real node_modules installs outside frozen snapshots; reinstall with npm ci.",
 "asset-copy":"card_images/graphics/rule_books in old full clones; only files byte-identical to the repository copy are removed.",
 "stale-workspace":"Validation workspaces older than --workspace-days: unchanged copied source and dependency links are removed; validation-workspace.json, edited and new files (results) stay in place.",
 "stray-test-dir":"Leftover .b5-*-test-XXXXXX temp folders (from mkdtemp in tests) in the repository root.",
 "store-orphan":".b5-runtime-store snapshots that no retained result, workspace or link references.",
 "crate-target":"Cargo profile folders in crates/*/target other than release (debug, probe, ...): stale builds accumulate there; the release addon the shadow gate loads stays.",
};

const sha=path=>{const h=createHash("sha256"),fd=openSync(path,"r"),buf=Buffer.allocUnsafe(1<<20);try{for(let n;(n=readSync(fd,buf,0,buf.length,null))>0;)h.update(buf.subarray(0,n));}finally{closeSync(fd);}return h.digest("hex");};
const posix=path=>path.split(sep).join("/");
const TAG="Signature: 8a477f597d28d172789f06886806bc55";
/** A directory carrying a standard cache-directory tag (Cargo writes one at each build root). */
const cacheTagged=dir=>{try{const fd=openSync(join(dir,"CACHEDIR.TAG"),"r"),buf=Buffer.alloc(TAG.length);try{readSync(fd,buf,0,buf.length,0);}finally{closeSync(fd);}return buf.toString("latin1")===TAG;}catch{return false;}};
/** Catalog files cited by a shadow run's case files. */
const citedCatalogs=run=>{const cited=new Set(),cases=join(run,"cases");
 for(const name of existsSync(cases)?readdirSync(cases):[])for(const m of readFileSync(join(cases,name),"utf8").matchAll(/"catalogFile":"\.\.\/catalogs\/([^"\/]+)"/g))cited.add(m[1]);
 return cited;};
const isShadowRun=names=>["cases","catalogs","commands"].every(n=>names.has(n));
const inside=(parent,child)=>{const local=relative(parent,child);return local===""||(!isAbsolute(local)&&local!==".."&&!local.startsWith(".."+sep));};

/** Size of a tree without following links: bytes, files, newest mtime (ms). */
function measure(path){
 const total={bytes:0,files:0,newest:0};
 const walk=dir=>{for(const entry of readdirSync(dir,{withFileTypes:true})){
  const full=join(dir,entry.name);
  if(entry.isSymbolicLink())continue;
  if(entry.isDirectory()){walk(full);continue;}
  const stat=lstatSync(full);total.bytes+=stat.size;total.files++;if(stat.mtimeMs>total.newest)total.newest=stat.mtimeMs;
 }};
 walk(path);return total;
}

/** Remove a path without following links; read-only files are made writable first. */
export function removeTree(path){
 const stat=lstatSync(path);
 if(stat.isSymbolicLink()){try{rmdirSync(path);}catch{unlinkSync(path);}return;}
 if(stat.isDirectory()){for(const name of readdirSync(path))removeTree(join(path,name));try{rmdirSync(path);}catch{chmodSync(path,0o777);rmdirSync(path);}return;}
 if(!(stat.mode&0o200))chmodSync(path,0o666);
 unlinkSync(path);
}

function docReferences(root){
 let tracked=[];
 try{tracked=execFileSync("git",["ls-files","*.md"],{cwd:root,encoding:"utf8"}).split(/\r?\n/).filter(Boolean);}catch{}
 const refs=new Set();
 for(const file of tracked){
  const text=readFileSync(join(root,file),"utf8");
  for(const match of text.matchAll(/\.b5-experiments\/[^\s)`'"<>\]|,;*]+/g)){
   // A citation names something under the tree; `.b5-experiments/...` or a trailing `/.` does not.
   const ref=match[0].replace(/[.:]+$/,"").replace(/\/+$/,"");
   if(/[A-Za-z0-9]/.test(ref.slice(".b5-experiments/".length)))refs.add(ref);
  }
 }
 return refs;
}

export function plan(root,{keepDays=3,workspaceDays=14}={}){
 const experiments=join(root,".b5-experiments"),store=join(root,".b5-runtime-store"),now=Date.now();
 const candidates=[],runs=[],storeRefs=new Map(),evidence=[];
 const refer=(key,from)=>{if(!storeRefs.has(key))storeRefs.set(key,new Set());storeRefs.get(key).add(from);};
 const linkRef=(link,from)=>{let target;try{target=resolve(dirname(link),readlinkSync(link));}catch{return;}
  if(inside(store,target)){const parts=posix(relative(store,target)).split("/");if(parts.length>=2)refer(parts[0]+"/"+parts[1],from);}};
 const jsonRef=(file,from)=>{try{const data=JSON.parse(readFileSync(file,"utf8"));
  if(data.schema==="b5.runtime-reference.v1"&&data.target)linkRef0(data.target,from);
  if(data.schema==="b5.validation-workspace.v1"&&data.dependencies?.target)linkRef0(data.dependencies.target,from);}catch{}};
 const linkRef0=(target,from)=>{if(inside(store,resolve(target))){const parts=posix(relative(store,resolve(target))).split("/");if(parts.length>=2)refer(parts[0]+"/"+parts[1],from);}};

 // One walk per run: totals, candidates, store references, largest evidence files.
 const scanRun=(top,label)=>{
  const run={path:posix(relative(root,top)),bytes:0,files:0,newest:0,classes:{}};
  const add=(cls,path,size,extra={})=>{candidates.push({class:cls,run:run.path,path:posix(relative(root,path)),bytes:size.bytes,files:size.files,newest:size.newest,...extra});run.classes[cls]=(run.classes[cls]??0)+size.bytes;};
  const walk=(dir,frozen,clone)=>{
   const entries=readdirSync(dir,{withFileTypes:true}),names=new Set(entries.map(e=>e.name));
   if(names.has("frozen-run.json"))frozen=true;
   if(!frozen&&!names.has("validation-workspace.json")&&["apps","packages","package.json","AGENTS.md"].every(n=>names.has(n)))clone=dir;
   if(!frozen&&isShadowRun(names)){
    const cited=citedCatalogs(dir),files=[];let bytes=0,newest=0;
    for(const e of readdirSync(join(dir,"catalogs"),{withFileTypes:true})){
     if(!e.isFile()||cited.has(e.name))continue;
     const stat=lstatSync(join(dir,"catalogs",e.name));files.push(e.name);bytes+=stat.size;newest=Math.max(newest,stat.mtimeMs);
    }
    if(files.length)add("shadow-catalog",join(dir,"catalogs"),{bytes,files:files.length,newest},{names:files,cited:cited.size});
   }
   for(const entry of entries){
    const full=join(dir,entry.name);
    if(entry.isSymbolicLink()){linkRef(full,run.path);continue;}
    if(entry.isDirectory()){
     if(!frozen){
      const cache=CACHE_NAMES.has(entry.name)||cacheTagged(full);
      if(cache||entry.name==="node_modules"||(clone===dir&&ASSET_NAMES.includes(entry.name))){
       if(entry.name==="node_modules")scanLinks(full,run.path);
       const size=measure(full);run.bytes+=size.bytes;run.files+=size.files;run.newest=Math.max(run.newest,size.newest);
       const cls=cache?"build-cache":entry.name==="node_modules"?"installed-deps":"asset-copy";
       if(cls!=="installed-deps"||size.bytes>1<<20)add(cls,full,size);
       continue;
      }
     }
     walk(full,frozen,clone);continue;
    }
    const stat=lstatSync(full);run.bytes+=stat.size;run.files++;if(stat.mtimeMs>run.newest)run.newest=stat.mtimeMs;
    if(entry.name.endsWith(".storage.json")||entry.name==="validation-workspace.json")jsonRef(full,run.path);
    if(stat.size>=256<<20)evidence.push({path:posix(relative(root,full)),bytes:stat.size});
   }
  };
  const scanLinks=(dir,from)=>{for(const entry of readdirSync(dir,{withFileTypes:true})){const full=join(dir,entry.name);
   if(entry.isSymbolicLink())linkRef(full,from);else if(entry.isDirectory()&&entry.name.startsWith("@"))scanLinks(full,from);}};
  if(lstatSync(top).isDirectory()&&cacheTagged(top)){const size=measure(top);Object.assign(run,{bytes:size.bytes,files:size.files,newest:size.newest});add("build-cache",top,size);}
  else if(lstatSync(top).isDirectory())walk(top,false,null);
  else{const stat=lstatSync(top);run.bytes=stat.size;run.files=1;run.newest=stat.mtimeMs;}
  // Workspaces: whole-workspace candidates, measured after the cache/dependency classes above.
  const workspaces=[];const find=(dir,depth)=>{if(depth>3)return;let entries;try{entries=readdirSync(dir,{withFileTypes:true});}catch{return;}
   if(entries.some(e=>e.name==="validation-workspace.json"&&e.isFile())){workspaces.push(dir);return;}
   if(entries.some(e=>e.name==="frozen-run.json"))return;
   for(const e of entries)if(e.isDirectory()&&!e.isSymbolicLink()&&e.name!=="node_modules")find(join(dir,e.name),depth+1);};
  if(lstatSync(top).isDirectory())find(top,0);
  for(const workspace of workspaces){
   const created=Date.parse(JSON.parse(readFileSync(join(workspace,"validation-workspace.json"),"utf8")).createdAt)||0;
   const size=measure(workspace);
   if(now-created>=workspaceDays*DAY)add("stale-workspace",workspace,size,{createdAt:new Date(created).toISOString()});
  }
  run.label=label;runs.push(run);return run;
 };

 const tops=existsSync(experiments)?readdirSync(experiments).map(name=>join(experiments,name)):[];
 for(const top of tops)scanRun(top,"experiment");
 // Crate build profiles: everything but release, which holds the addon the gate loads.
 for(const crate of existsSync(join(root,"crates"))?readdirSync(join(root,"crates"),{withFileTypes:true}):[]){
  const target=join(root,"crates",crate.name,"target");
  if(!crate.isDirectory()||crate.isSymbolicLink()||!cacheTagged(target))continue;
  const run={path:posix(relative(root,target)),bytes:0,files:0,newest:0,classes:{},label:"crate-target"};
  for(const entry of readdirSync(target,{withFileTypes:true})){
   const size=entry.isDirectory()&&!entry.isSymbolicLink()?measure(join(target,entry.name)):{bytes:lstatSync(join(target,entry.name)).size,files:1,newest:0};
   run.bytes+=size.bytes;run.files+=size.files;run.newest=Math.max(run.newest,size.newest);
   if(!entry.isDirectory()||entry.isSymbolicLink()||entry.name==="release")continue;
   candidates.push({class:"crate-target",run:run.path,path:posix(relative(root,join(target,entry.name))),bytes:size.bytes,files:size.files,newest:size.newest});
   run.classes["crate-target"]=(run.classes["crate-target"]??0)+size.bytes;
  }
  runs.push(run);
 }
 for(const name of readdirSync(root))if(STRAY.test(name)){
  const run=scanRun(join(root,name),"stray");
  candidates.push({class:"stray-test-dir",run:run.path,path:run.path,bytes:run.bytes,files:run.files,newest:run.newest});
  run.classes["stray-test-dir"]=run.bytes;
 }
 // References from outside the experiment tree (training data, import outputs).
 for(const extra of ["data","tools/import/out"]){const dir=join(root,extra);if(!existsSync(dir))continue;
  const walk=d=>{for(const e of readdirSync(d,{withFileTypes:true})){const full=join(d,e.name);
   if(e.isSymbolicLink())linkRef(full,extra);else if(e.isDirectory()&&e.name!=="node_modules")walk(full);
   else if(e.name.endsWith(".storage.json")||e.name==="validation-workspace.json")jsonRef(full,extra);}};walk(dir);}

 // Protection: whole run is skipped while anything in it changed within keepDays.
 const recent=new Set(runs.filter(r=>now-r.newest<keepDays*DAY).map(r=>r.path));
 const refs=docReferences(root),pinned=new Set();
 const kept=[];
 for(const c of candidates){
  if(recent.has(c.run)){kept.push({...c,skip:"recent"});continue;}
  if(c.class!=="stale-workspace"&&[...refs].some(ref=>inside(join(root,c.path),join(root,ref)))){kept.push({...c,skip:"doc-reference"});pinned.add(c.path);continue;}
 }
 const active=candidates.filter(c=>!recent.has(c.run)&&!pinned.has(c.path));

 // Store orphans: unreferenced, and not created within keepDays.
 const orphans=[];
 for(const kind of existsSync(store)?readdirSync(store):[])for(const key of readdirSync(join(store,kind))){
  if(key.startsWith(".pending-"))continue;
  const id=kind+"/"+key,path=join(store,kind,key),size=measure(path);
  if(storeRefs.has(id))continue;
  if(now-Math.max(lstatSync(path).mtimeMs,size.newest)<keepDays*DAY)continue;
  orphans.push({class:"store-orphan",run:".b5-runtime-store",path:posix(relative(root,path)),bytes:size.bytes,files:size.files,newest:size.newest});
 }
 active.push(...orphans);
 // A workspace candidate overlaps with its own cache/dependency candidates; count its bytes net of them.
 for(const w of active.filter(c=>c.class==="stale-workspace")){
  const nested=active.filter(c=>c!==w&&c.path.startsWith(w.path+"/")).reduce((s,c)=>s+c.bytes,0);
  w.netBytes=w.bytes-nested;
 }
 return {schema:"b5.experiment-cleanup-plan.v1",createdAt:new Date(now).toISOString(),root,keepDays,workspaceDays,
  totalBytes:runs.reduce((s,r)=>s+r.bytes,0),runs:runs.sort((a,b)=>b.bytes-a.bytes),candidates:active,skipped:kept,
  storeReferenced:storeRefs.size,largeEvidence:evidence.sort((a,b)=>b.bytes-a.bytes).slice(0,40),docReferences:refs.size};
}

/** Idle Cargo output in every worktree of root: whole profiles except release, else single incremental caches. Reads no evidence. */
export function pruneBuilds(root,{hours=24,remove=false}={}){
 const cutoff=Date.now()-hours*3600000,rows=[];
 const worktrees=execFileSync("git",["worktree","list","--porcelain"],{cwd:root,encoding:"utf8"}).split(/\r?\n/).filter(l=>l.startsWith("worktree ")).map(l=>resolve(l.slice(9)));
 const folders=dir=>existsSync(dir)?readdirSync(dir,{withFileTypes:true}).filter(e=>e.isDirectory()&&!e.isSymbolicLink()).map(e=>join(dir,e.name)):[];
 const prune=(path,target)=>{
  let size;try{size=measure(path);}catch(error){rows.push({path,bytes:0,result:"in-use",error:error.code});return true;}
  if(!size.files)return true;
  if(Math.max(size.newest,lstatSync(path).mtimeMs)>=cutoff)return false;
  if(!remove){rows.push({path,bytes:size.bytes,result:"would-remove"});return true;}
  // Windows refuses to rename a folder with open files, so a running build keeps its whole cache.
  const doomed=join(target,".cleanup-"+process.pid+"-"+rows.length);
  try{renameSync(path,doomed);}catch(error){rows.push({path,bytes:0,result:"in-use",error:error.code});return true;}
  try{removeTree(doomed);rows.push({path,bytes:size.bytes,result:"removed"});}catch(error){rows.push({path,bytes:0,result:"partly-removed",left:doomed,error:error.code});}
  return true;
 };
 for(const worktree of worktrees)for(const crate of folders(join(worktree,"crates"))){
  const target=join(crate,"target");
  if(!existsSync(target)||lstatSync(target).isSymbolicLink()||!cacheTagged(target))continue;
  for(const profile of folders(target))if(!profile.endsWith(sep+"release")&&!prune(profile,target))for(const cache of folders(join(profile,"incremental")))prune(cache,target);
 }
 return rows;
}

const gb=n=>(n/2**30).toFixed(2)+" GB";
export function report(p){
 const byClass={};for(const c of p.candidates)byClass[c.class]=(byClass[c.class]??0)+(c.netBytes??c.bytes);
 const lines=[`# Experiment storage cleanup plan`,``,`Created ${p.createdAt}. Dry run: nothing was deleted.`,``,
  `Scanned ${gb(p.totalBytes)} (logical bytes, links not followed) in ${p.runs.length} top-level entries. Runs changed in the last ${p.keepDays} days are protected.`,``,
  `| Class | Reclaimable | Candidates | Meaning |`,`|---|---:|---:|---|`];
 for(const [cls,meaning] of Object.entries(CLASSES))lines.push(`| ${cls} | ${gb(byClass[cls]??0)} | ${p.candidates.filter(c=>c.class===cls).length} | ${meaning} |`);
 const skipped={};for(const s of p.skipped)skipped[s.skip]=(skipped[s.skip]??0)+s.bytes;
 lines.push(``,`Protected candidates: ${Object.entries(skipped).map(([k,v])=>`${k} ${gb(v)}`).join(", ")||"none"}. Store snapshots referenced: ${p.storeReferenced}.`,``,
  `## Largest top-level entries`,``,`| Entry | Size | Reclaimable by class | Kept (evidence and other) |`,`|---|---:|---|---:|`);
 for(const r of p.runs.slice(0,40)){
  const own=p.candidates.filter(c=>c.run===r.path);const reclaim=own.reduce((s,c)=>s+(c.netBytes??c.bytes),0);
  const parts={};for(const c of own)parts[c.class]=(parts[c.class]??0)+(c.netBytes??c.bytes);
  lines.push(`| ${r.path} | ${gb(r.bytes)} | ${Object.entries(parts).map(([k,v])=>`${k} ${gb(v)}`).join(", ")||"—"} | ${gb(Math.max(0,r.bytes-reclaim))} |`);
 }
 lines.push(``,`## Largest single evidence files (kept)`,``,...p.largeEvidence.map(e=>`- ${e.path}: ${gb(e.bytes)}`));
 return lines.join("\n")+"\n";
}

/** Apply: re-check each selected candidate, then remove it. Logs every action to applied.jsonl. */
export function apply(planPath,classes,{maxAgeDays=7}={}){
 const p=JSON.parse(readFileSync(planPath,"utf8"));
 if(p.schema!=="b5.experiment-cleanup-plan.v1")throw new Error("Not a cleanup plan.");
 if(Date.now()-Date.parse(p.createdAt)>maxAgeDays*DAY)throw new Error("Plan is older than "+maxAgeDays+" days; make a new one.");
 for(const cls of classes)if(!CLASSES[cls])throw new Error("Unknown class: "+cls);
 const root=p.root,log=join(dirname(planPath),"applied.jsonl"),protectedRoots=[".b5-experiments",".b5-runtime-store"].map(d=>join(root,d));
 const refs=docReferences(root);
 let freed=0;
 const note=row=>{appendFileSync(log,JSON.stringify({at:new Date().toISOString(),...row})+"\n");};
 // Deeper paths first, so a workspace is processed after its own caches.
 for(const c of p.candidates.filter(c=>classes.includes(c.class)).sort((a,b)=>b.path.length-a.path.length)){
  const path=join(root,c.path);
  if(c.class==="crate-target"&&!(cacheTagged(dirname(path))&&dirname(dirname(dirname(path)))===join(root,"crates")&&!path.endsWith(sep+"release"))){note({...c,result:"refused-not-crate-profile"});continue;}
  if(c.class!=="stray-test-dir"&&c.class!=="crate-target"&&!protectedRoots.some(r=>inside(r,path)&&r!==path)){note({...c,result:"refused-outside-roots"});continue;}
  if(c.class==="stray-test-dir"&&(dirname(path)!==root||!STRAY.test(c.path))){note({...c,result:"refused-not-stray"});continue;}
  if(!existsSync(path)){note({...c,result:"missing"});continue;}
  if(lstatSync(path).isSymbolicLink()){note({...c,result:"refused-link"});continue;}
  if(c.class==="shadow-catalog"){freed+=pruneCatalogs(path,c,note);continue;}
  if(c.class!=="stale-workspace"){
   const now=measure(path);
   if(now.newest>c.newest){note({...c,result:"changed-since-plan"});continue;}
  }
  if(c.class==="asset-copy"){freed+=pruneIdentical(root,path,c,note);continue;}
  if(c.class==="stale-workspace"){freed+=slimWorkspace(root,path,c,refs,note);continue;}
  // A running program (e.g. a server exe) locks its files on Windows: skip that candidate, keep going.
  try{removeTree(path);}catch(error){if(error.code!=="EPERM"&&error.code!=="EBUSY")throw error;note({...c,result:"skipped-in-use",file:error.path});continue;}
  freed+=c.bytes;note({...c,result:"removed"});
 }
 return {freed,log};
}

function pruneCatalogs(path,c,note){
 const cited=citedCatalogs(dirname(path));let freed=0,kept=0;
 for(const name of c.names){
  const file=join(path,name);
  if(name.includes("/")||name.includes("\\")||!existsSync(file)){continue;}
  const stat=lstatSync(file);
  // Cited since the plan, or rewritten: keep.
  if(cited.has(name)||!stat.isFile()||stat.mtimeMs>c.newest){kept++;continue;}
  removeTree(file);freed+=stat.size;
 }
 note({...c,names:undefined,result:"pruned-uncited",freedBytes:freed,keptFiles:kept});return freed;
}

function pruneIdentical(root,path,c,note){
 const clone=dirname(path),name=relative(clone,path);let freed=0,kept=0;
 const walk=dir=>{for(const e of readdirSync(dir,{withFileTypes:true})){const full=join(dir,e.name);
  if(e.isSymbolicLink())continue;if(e.isDirectory()){walk(full);try{rmdirSync(full);}catch{}continue;}
  const original=join(root,name,relative(path,full));
  const size=lstatSync(full).size;
  if(existsSync(original)&&lstatSync(original).size===size&&sha(original)===sha(full)){removeTree(full);freed+=size;}else kept++;}};
 walk(path);try{rmdirSync(path);}catch{}
 note({...c,result:"pruned-identical",freedBytes:freed,keptFiles:kept});return freed;
}

function slimWorkspace(root,path,c,refs,note){
 const manifest=JSON.parse(readFileSync(join(path,"validation-workspace.json"),"utf8"));
 const copied=new Map(manifest.files.map(f=>[posix(f.path),f.hash]));
 const referenced=[...refs].map(r=>join(root,r));
 let freed=0,keptFiles=0;
 const walk=(dir,local)=>{for(const e of readdirSync(dir,{withFileTypes:true})){
  const full=join(dir,e.name),rel=local?local+"/"+e.name:e.name;
  if(e.isSymbolicLink()){removeTree(full);continue;}
  if(e.isDirectory()){walk(full,rel);try{rmdirSync(full);}catch{}continue;}
  if(rel==="validation-workspace.json"||referenced.some(r=>inside(r,full)||inside(full,r))){keptFiles++;continue;}
  const hash=copied.get(rel);
  // Unchanged copied source is reproducible from the manifest hashes; edits and new files stay.
  if(hash&&sha(full)===hash){const size=lstatSync(full).size;removeTree(full);freed+=size;}else keptFiles++;
 }};
 walk(path,"");
 writeFileSync(join(path,"SLIMMED.json"),JSON.stringify({schema:"b5.slimmed-workspace.v1",at:new Date().toISOString(),
  note:"Unchanged copied source and dependency links were removed; edited and new files were kept. Recreate with npm run experiment:workspace to rerun.",freedBytes:freed,keptFiles},null,2)+"\n");
 note({...c,result:"slimmed",freedBytes:freed,keptFiles});return freed;
}

const stamp=()=>new Date().toISOString().replace(/[:.]/g,"-").slice(0,19);
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [command,...rest]=process.argv.slice(2);
 const option=(name,fallback)=>{const i=rest.indexOf("--"+name);return i>=0?rest[i+1]:fallback;};
 const root=option("root")?resolve(option("root")):projectRoot(process.cwd());
 if(command==="plan"){
  // Audits live with the main checkout, also when planning a worktree with --root.
  const out=join(projectRoot(process.cwd()),".b5-storage-audits","cleanup-"+stamp()+(option("root")?"-"+posix(resolve(option("root"))).split("/").pop():""));
  mkdirSync(out,{recursive:true});
  const p=plan(root,{keepDays:Number(option("keep-days",3)),workspaceDays:Number(option("workspace-days",14))});
  writeFileSync(join(out,"plan.json"),JSON.stringify(p,null,1)+"\n");
  writeFileSync(join(out,"report.md"),report(p));
  console.log(report(p).split("\n").slice(0,16).join("\n"));
  console.log("Plan: "+join(out,"plan.json"));
 }else if(command==="apply"){
  const classes=(option("classes","")||"").split(",").filter(Boolean);
  if(!rest[0]||!classes.length)throw new Error("Usage: apply <plan.json> --classes <class,...>");
  const result=apply(resolve(rest[0]),classes);
  console.log(`Freed ${gb(result.freed)}. Log: ${result.log}`);
 }else if(command==="builds"){
  const main=projectRoot(process.cwd()),remove=rest.includes("--apply"),hours=Number(option("hours",24));
  if(!(hours>=1))throw new Error("--hours must be at least 1.");
  const rows=pruneBuilds(main,{hours,remove});
  if(remove){mkdirSync(join(main,".b5-storage-audits"),{recursive:true});appendFileSync(join(main,".b5-storage-audits","builds.jsonl"),JSON.stringify({at:new Date().toISOString(),hours,rows})+"\n");}
  for(const r of rows)console.log(r.result+" "+gb(r.bytes)+" "+r.path);
  console.log((remove?"Freed ":"Would free ")+gb(rows.reduce((s,r)=>s+r.bytes,0)));
 }else{
  console.log("Usage: builds [--hours N] [--apply] | plan [--root <checkout>] [--keep-days N] [--workspace-days N] | apply <plan.json> --classes "+Object.keys(CLASSES).join(","));
 }
}
