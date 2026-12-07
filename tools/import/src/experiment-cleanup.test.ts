import {it,expect} from "vitest";
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync,utimesSync,readdirSync,lstatSync,symlinkSync,chmodSync} from "node:fs";
import {join,dirname} from "node:path";
import {execFileSync} from "node:child_process";
// @ts-expect-error Standalone storage tooling has no TS dependency.
import {createValidationWorkspace} from "./create-validation-workspace.mjs";
// @ts-expect-error Standalone storage tooling has no TS dependency.
import {plan,apply,pruneBuilds} from "./experiment-cleanup.mjs";

const CARGO_TAG="Signature: 8a477f597d28d172789f06886806bc55";
const OLD=new Date("2026-01-01T00:00:00Z");
const age=(path:string)=>{const s=lstatSync(path);if(s.isSymbolicLink())return;if(s.isDirectory())for(const n of readdirSync(path))age(join(path,n));utimesSync(path,OLD,OLD);};

it("removes only reviewed regenerable classes and keeps evidence, edits, links' targets and referenced snapshots",()=>{
 const dir=mkdtempSync(join(process.cwd(),".b5-cleanup-storage-test-")),root=join(dir,"root");
 const put=(path:string,data:string|Buffer)=>{const file=join(root,path);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,data);return file;};
 try{
  put("package.json",JSON.stringify({workspaces:["packages/*"]}));put("AGENTS.md","agents");
  put("packages/example/package.json",JSON.stringify({name:"@b5/example"}));put("packages/example/src/index.ts","base");
  put("tools/import/src/runner.ts","runner");put("node_modules/example/index.js","dependency");put("card_images/a.webp","art-a");put("card_images/b.webp","art-b");
  execFileSync("git",["init","-q"],{cwd:root});
  put("docs/evidence.md","See .b5-experiments/legacy/results/summary.json and .b5-experiments/pinned/target/keep.bin (runs live under .b5-experiments/... and .b5-experiments/.)");
  execFileSync("git",["add","docs/evidence.md"],{cwd:root});

  // Stale validation workspace: one edited file, one new result, one unchanged copy, dependency junctions.
  const ws=join(root,".b5-experiments/old-run/validation");
  createValidationWorkspace(root,ws);
  const manifestPath=join(ws,"validation-workspace.json"),manifest=JSON.parse(readFileSync(manifestPath,"utf8"));
  manifest.createdAt=OLD.toISOString();writeFileSync(manifestPath,JSON.stringify(manifest));
  writeFileSync(join(ws,"packages/example/src/index.ts"),"candidate edit");
  put(".b5-experiments/old-run/validation/out/result.json","result evidence");
  put(".b5-experiments/old-run/validation/target/CACHEDIR.TAG",CARGO_TAG);
  put(".b5-experiments/old-run/validation/target/debug/big.rlib","x".repeat(4096));
  put(".b5-experiments/old-run/profile.cpuprofile","profile evidence");
  // Legacy full clone: real node_modules install and asset copies, one differing.
  for(const f of ["AGENTS.md","package.json"])put(".b5-experiments/legacy/"+f,"x");
  mkdirSync(join(root,".b5-experiments/legacy/apps"));mkdirSync(join(root,".b5-experiments/legacy/packages"));
  put(".b5-experiments/legacy/node_modules/lib/big.js",Buffer.alloc(2<<20,1));
  put(".b5-experiments/legacy/card_images/a.webp","art-a");put(".b5-experiments/legacy/card_images/b.webp","art-b CHANGED");
  put(".b5-experiments/legacy/results/summary.json","summary evidence");
  // A cargo target that a tracked doc cites.
  put(".b5-experiments/pinned/target/CACHEDIR.TAG",CARGO_TAG);put(".b5-experiments/pinned/target/keep.bin","cited");
  // Frozen snapshot content is never a candidate, even a target directory inside it.
  put(".b5-experiments/frozen/source/frozen-run.json","{}");put(".b5-experiments/frozen/source/target/CACHEDIR.TAG",CARGO_TAG);
  // Store: one snapshot referenced by a result link, one orphan (read-only file).
  const kept=put(".b5-runtime-store/runtimes/aaa/file.js","referenced");
  const orphan=put(".b5-runtime-store/runtimes/bbb/file.js","orphan");chmodSync(orphan,0o444);
  symlinkSync(dirname(kept),join(root,".b5-experiments/frozen/runtime"),"junction");
  put(".b5-stray-test-AbC123/leftover.txt","temp");
  // Cargo build roots of any name, nested or top level; a tag without the signature is not a cache.
  const TAG="Signature: 8a477f597d28d172789f06886806bc55"+"\n# cargo";
  put(".b5-experiments/old-run/release/CACHEDIR.TAG",TAG);put(".b5-experiments/old-run/release/debug/x.rlib","build");
  put(".b5-experiments/lint-target/CACHEDIR.TAG",TAG);put(".b5-experiments/lint-target/debug/y.rlib","build");
  put(".b5-experiments/old-run/notes/CACHEDIR.TAG","not a cache tag");put(".b5-experiments/old-run/notes/n.md","notes");
  // Crate build profiles: debug and custom profiles go, release (the gate's addon) stays.
  put("crates/k/target/CACHEDIR.TAG",CARGO_TAG);put("crates/k/target/debug/deps/old.rlib","stale");
  put("crates/k/target/probe/deps/p.rlib","probe build");put("crates/k/target/release/k.node","addon");
  put("crates/k/src/lib.rs","source");age(join(root,"crates"));
  // Shadow run: one catalog cited by a case, one uncited.
  const shadow=".b5-experiments/shadow-old/full";
  put(shadow+"/commands/a.jsonl","{}");put(shadow+"/summary.json","{}");
  put(shadow+"/cases/c1.json",'{"exchanges":[{"request":{"op":"load","catalogFile":"../catalogs/cited.json"}}]}');
  put(shadow+"/catalogs/cited.json","cited catalog");put(shadow+"/catalogs/uncited.json","uncited catalog");
  for(const top of [".b5-experiments",".b5-runtime-store",".b5-stray-test-AbC123"])age(join(root,top));
  // A recent run is protected as a whole.
  put(".b5-experiments/recent/target/CACHEDIR.TAG",CARGO_TAG);

  const p=plan(root,{keepDays:3,workspaceDays:14});
  const byClass=(cls:string)=>p.candidates.filter((c:any)=>c.class===cls).map((c:any)=>c.path).sort();
  expect(byClass("build-cache")).toEqual([".b5-experiments/lint-target",".b5-experiments/old-run/release",".b5-experiments/old-run/validation/target"]);
  expect(byClass("shadow-catalog")).toEqual([".b5-experiments/shadow-old/full/catalogs"]);
  expect(byClass("crate-target")).toEqual(["crates/k/target/debug","crates/k/target/probe"]);
  expect(p.candidates.find((c:any)=>c.class==="shadow-catalog").names).toEqual(["uncited.json"]);
  expect(byClass("installed-deps")).toEqual([".b5-experiments/legacy/node_modules"]);
  expect(byClass("asset-copy")).toEqual([".b5-experiments/legacy/card_images"]);
  expect(byClass("stale-workspace")).toEqual([".b5-experiments/old-run/validation"]);
  expect(byClass("stray-test-dir")).toEqual([".b5-stray-test-AbC123"]);
  expect(byClass("store-orphan").filter((s:string)=>s.endsWith("/bbb"))).toEqual([".b5-runtime-store/runtimes/bbb"]);
  expect(byClass("store-orphan")).not.toContain(".b5-runtime-store/runtimes/aaa");
  // The workspace's dependency snapshot is referenced by its manifest and junctions.
  expect(byClass("store-orphan").some((s:string)=>s.includes("validation-dependencies"))).toBe(false);
  expect(p.skipped.map((s:any)=>[s.path,s.skip])).toEqual(expect.arrayContaining([
   [".b5-experiments/pinned/target","doc-reference"],[".b5-experiments/recent/target","recent"]]));

  const planPath=put(".b5-storage-audits/test/plan.json",JSON.stringify(p));
  // Nothing outside the reviewed classes is touched.
  apply(planPath,["build-cache"]);
  expect(existsSync(join(ws,"target"))).toBe(false);
  expect(existsSync(join(root,".b5-experiments/legacy/node_modules/lib/big.js"))).toBe(true);
  expect(()=>apply(planPath,["everything"])).toThrow(/Unknown class/);

  expect(existsSync(join(root,".b5-experiments/lint-target"))).toBe(false);
  expect(existsSync(join(root,".b5-experiments/old-run/release"))).toBe(false);
  expect(readFileSync(join(root,".b5-experiments/old-run/notes/n.md"),"utf8")).toBe("notes");
  const result=apply(planPath,["crate-target","shadow-catalog","installed-deps","asset-copy","stale-workspace","stray-test-dir","store-orphan"]);
  expect(result.freed).toBeGreaterThan(2<<20);
  expect(existsSync(join(root,".b5-experiments/legacy/node_modules"))).toBe(false);
  expect(existsSync(join(root,".b5-experiments/legacy/card_images/a.webp"))).toBe(false);
  expect(readFileSync(join(root,".b5-experiments/legacy/card_images/b.webp"),"utf8")).toBe("art-b CHANGED");
  expect(readFileSync(join(root,".b5-experiments/legacy/results/summary.json"),"utf8")).toBe("summary evidence");
  // Workspace: edits, new results and the manifest stay; unchanged copies and junctions go; link targets survive.
  expect(readFileSync(join(ws,"packages/example/src/index.ts"),"utf8")).toBe("candidate edit");
  expect(readFileSync(join(ws,"out/result.json"),"utf8")).toBe("result evidence");
  expect(existsSync(join(ws,"validation-workspace.json"))).toBe(true);
  expect(existsSync(join(ws,"SLIMMED.json"))).toBe(true);
  expect(existsSync(join(ws,"packages/example/package.json"))).toBe(false);
  expect(existsSync(join(ws,"node_modules/example"))).toBe(false);
  expect(readFileSync(join(manifest.dependencies.target,"node_modules/example/index.js"),"utf8")).toBe("dependency");
  expect(readFileSync(join(root,".b5-experiments/old-run/profile.cpuprofile"),"utf8")).toBe("profile evidence");
  expect(readFileSync(join(root,".b5-experiments/pinned/target/keep.bin"),"utf8")).toBe("cited");
  expect(existsSync(join(root,".b5-experiments/frozen/source/target"))).toBe(true);
  expect(readFileSync(join(root,".b5-experiments/frozen/runtime/file.js"),"utf8")).toBe("referenced");
  expect(existsSync(join(root,".b5-runtime-store/runtimes/bbb"))).toBe(false);
  expect(existsSync(join(root,".b5-stray-test-AbC123"))).toBe(false);
  expect(readFileSync(join(root,shadow,"catalogs/cited.json"),"utf8")).toBe("cited catalog");
  expect(existsSync(join(root,shadow,"catalogs/uncited.json"))).toBe(false);
  expect(existsSync(join(root,"crates/k/target/debug"))).toBe(false);
  expect(existsSync(join(root,"crates/k/target/probe"))).toBe(false);
  expect(readFileSync(join(root,"crates/k/target/release/k.node"),"utf8")).toBe("addon");
  expect(readFileSync(join(root,"crates/k/src/lib.rs"),"utf8")).toBe("source");
  expect(readFileSync(join(root,".b5-storage-audits/test/applied.jsonl"),"utf8")).toMatch(/"result":"slimmed"/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

it("prunes idle build output in every worktree and keeps release, recent caches and anything outside a Cargo target",()=>{
 const dir=mkdtempSync(join(process.cwd(),".b5-cleanup-builds-test-")),root=join(dir,"root"),lane=join(dir,"lane");
 const git=(...args:string[])=>execFileSync("git",["-c","user.name=t","-c","user.email=t@t",...args],{cwd:root});
 const put=(base:string,path:string,data="build")=>{const file=join(base,path);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,data);};
 try{
  mkdirSync(root);git("init","-q");git("commit","-q","--allow-empty","-m","base");git("worktree","add","-q",lane);
  for(const base of [root,lane]){put(base,"crates/k/target/CACHEDIR.TAG",CARGO_TAG);put(base,"crates/k/target/debug/deps/old.rlib");put(base,"crates/k/target/release/k.node");}
  put(lane,"crates/k/target/probe/incremental/old/a.bin");put(lane,"crates/k/target/probe/incremental/new/b.bin");put(lane,"crates/k/target/probe/deps/p.rlib");
  put(lane,"crates/untagged/target/debug/result.json","evidence");
  age(join(root,"crates"));age(join(lane,"crates"));
  put(lane,"crates/k/target/probe/incremental/new/b.bin");
  const gone=[join(root,"crates/k/target/debug"),join(lane,"crates/k/target/debug"),join(lane,"crates/k/target/probe/incremental/old")];
  expect(pruneBuilds(root).map((r:{path:string})=>r.path).sort()).toEqual([...gone].sort());
  expect(gone.every(existsSync)).toBe(true);
  expect(pruneBuilds(root,{remove:true}).map((r:{result:string})=>r.result)).toEqual(["removed","removed","removed"]);
  expect(gone.some(existsSync)).toBe(false);
  for(const path of ["k/target/release/k.node","k/target/probe/incremental/new/b.bin","k/target/probe/deps/p.rlib","untagged/target/debug/result.json"])expect(existsSync(join(lane,"crates",path))).toBe(true);
  expect(readdirSync(join(lane,"crates/k/target")).sort()).toEqual(["CACHEDIR.TAG","probe","release"]);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
