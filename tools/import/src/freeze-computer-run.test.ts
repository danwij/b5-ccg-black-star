import {it,expect} from "vitest";
import {existsSync,mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {join,dirname} from "node:path";
// @ts-expect-error Standalone Node launcher intentionally has no TS dependency.
import {freezeComputerRun} from "./freeze-computer-run.mjs";
it("freezes dependencies and workspace resolution and detects edits to the snapshot",()=>{
 const dir=mkdtempSync(join(process.cwd(),".b5-freeze-test-")),root=join(dir,"source"),snapshot=join(dir,"snapshot");
 const put=(path:string,value:string)=>{const target=join(root,path);mkdirSync(dirname(target),{recursive:true});writeFileSync(target,value);};
 try{
  for(const path of ["node_modules/example/index.js","packages/example/src/index.ts","tools/import/src/runner.ts","tools/default-decks/seed.json"])put(path,"original");
  put("node_modules/unused-ui/index.js","not needed");
  put("node_modules/example/package.json",JSON.stringify({name:"example"}));
  put("packages/example/package.json",JSON.stringify({name:"@b5/example"}));
  for(const path of ["package.json","package-lock.json","tsconfig.json","tsconfig.base.json"])put(path,"{}");
  expect(()=>freezeComputerRun(root,snapshot,1,["example","@b5/example"])).toThrow("budget");
  freezeComputerRun(root,snapshot,undefined,["example","@b5/example"]);
  put("packages/example/src/index.ts","changed");put("node_modules/example/index.js","changed");
  expect(existsSync(join(snapshot,"node_modules/unused-ui"))).toBe(false);
  expect(readFileSync(join(snapshot,"node_modules/@b5/example/src/index.ts"),"utf8")).toBe("original");
  expect(readFileSync(join(snapshot,"node_modules/example/index.js"),"utf8")).toBe("original");
  expect(freezeComputerRun(root,snapshot,undefined,["example","@b5/example"])).toBe(snapshot);
  writeFileSync(join(snapshot,"packages/example/src/index.ts"),"tampered");
  expect(()=>freezeComputerRun(root,snapshot,undefined,["example","@b5/example"])).toThrow("modified");
 }finally{rmSync(dir,{recursive:true,force:true});}
});
