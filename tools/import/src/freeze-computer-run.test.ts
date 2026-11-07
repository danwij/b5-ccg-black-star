import {it,expect} from "vitest";
import {existsSync,mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,chmodSync,realpathSync} from "node:fs";
import {join,dirname} from "node:path";
import {execFileSync} from "node:child_process";
// @ts-expect-error Standalone Node launcher intentionally has no TS dependency.
import {freezeComputerRun,exportFrozenRun} from "./freeze-computer-run.mjs";
it("freezes dependencies and workspace resolution and detects edits to the snapshot",()=>{
 const dir=mkdtempSync(join(process.cwd(),".b5-freeze-test-")),root=join(dir,"source"),snapshot=join(dir,"snapshot");
 const put=(path:string,value:string)=>{const target=join(root,path);mkdirSync(dirname(target),{recursive:true});writeFileSync(target,value);};
 try{
  for(const path of ["node_modules/example/index.js","packages/example/src/index.ts","tools/import/src/runner.ts","tools/default-decks/seed.json"])put(path,"original");
  for(const name of ["freeze-computer-run.mjs","experiment-storage.mjs"])put("tools/import/src/"+name,readFileSync(join(process.cwd(),"tools/import/src",name),"utf8"));
  put("node_modules/unused-ui/index.js","not needed");
  put("node_modules/example/package.json",JSON.stringify({name:"example"}));
  put("packages/example/package.json",JSON.stringify({name:"@b5/example"}));
  for(const path of ["package.json","package-lock.json","tsconfig.json","tsconfig.base.json"])put(path,"{}");
  put("package.json",JSON.stringify({workspaces:["packages/*"]}));
  expect(()=>freezeComputerRun(root,snapshot,1,["example","@b5/example"])).toThrow("budget");
  freezeComputerRun(root,snapshot,undefined,["example","@b5/example"]);
  const second=join(dir,"second");freezeComputerRun(root,second,undefined,["example","@b5/example"]);
  expect(realpathSync(second)).toBe(realpathSync(snapshot));
  expect(readFileSync(snapshot+".manifest.json")).toEqual(readFileSync(join(snapshot,"frozen-run.json")));
  const fromFrozen=join(dir,"from-frozen");freezeComputerRun(snapshot,fromFrozen,undefined,["example","@b5/example"]);
  expect(realpathSync(fromFrozen)).toBe(realpathSync(snapshot));
  const portable=exportFrozenRun(snapshot,join(dir,"portable"));
  expect(realpathSync(portable)).not.toBe(realpathSync(snapshot));
  expect(readFileSync(join(portable,"frozen-run.json"))).toEqual(readFileSync(join(snapshot,"frozen-run.json")));
  const cliExport=join(dir,"cli-export");
  execFileSync(process.execPath,[join(snapshot,"tools/import/src/freeze-computer-run.mjs"),"--export",snapshot,cliExport]);
  expect(readFileSync(join(cliExport,"frozen-run.json"))).toEqual(readFileSync(join(snapshot,"frozen-run.json")));
  put("packages/example/src/index.ts","changed");put("node_modules/example/index.js","changed");
  expect(existsSync(join(snapshot,"node_modules/unused-ui"))).toBe(false);
  expect(readFileSync(join(snapshot,"node_modules/@b5/example/src/index.ts"),"utf8")).toBe("original");
  expect(readFileSync(join(snapshot,"node_modules/example/index.js"),"utf8")).toBe("original");
  expect(freezeComputerRun(root,snapshot,undefined,["example","@b5/example"])).toBe(snapshot);
  chmodSync(join(snapshot,"packages/example/src/index.ts"),0o644);writeFileSync(join(snapshot,"packages/example/src/index.ts"),"tampered");
  expect(()=>freezeComputerRun(root,snapshot,undefined,["example","@b5/example"])).toThrow("modified");
 }finally{rmSync(dir,{recursive:true,force:true});}
});
