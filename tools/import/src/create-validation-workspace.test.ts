import {it,expect} from "vitest";
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,realpathSync,rmSync,chmodSync} from "node:fs";
import {join,dirname} from "node:path";
// @ts-expect-error Standalone storage tooling has no TS dependency.
import {createValidationWorkspace,verifyValidationDependencies} from "./create-validation-workspace.mjs";

it("shares sealed dependencies while keeping candidate edits and result evidence independent",()=>{
 const dir=mkdtempSync(join(process.cwd(),".b5-validation-storage-test-")),root=join(dir,"root"),a=join(dir,"a"),b=join(dir,"b");
 const put=(path:string,data:string)=>{const file=join(root,path);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,data);};
 try{
  put("package.json",JSON.stringify({workspaces:["packages/*"]}));
  put("packages/example/package.json",JSON.stringify({name:"@b5/example"}));put("packages/example/src/index.ts","base");
  put("node_modules/example/package.json",JSON.stringify({name:"example"}));put("node_modules/example/index.js","dependency");
  put("apps/client/node_modules/nested/index.js","nested dependency");put("apps/client/src/main.ts","client");
  put("tools/import/src/runner.ts","runner");put("tools/import/out/old.cpuprofile","old profile");
  put("tools/import/out/old-result.json","old result");put("replays.sqlite","private replay");put(".env","secret");
  put("apps/client/dist/old.js","compiled output");put("node_modules/.vite/cache.json","cache");
  put("card_images/card.webp","art");put("data.sqlite","catalog input");
  const first=createValidationWorkspace(root,a),second=createValidationWorkspace(root,b);
  expect(first.dependencies.target).toBe(second.dependencies.target);
  expect(second.dependencies.reused).toBe(true);
  expect(realpathSync(join(a,"node_modules/example"))).toBe(realpathSync(join(b,"node_modules/example")));
  expect(readFileSync(join(a,"apps/client/node_modules/nested/index.js"),"utf8")).toBe("nested dependency");
  for(const excluded of ["tools/import/out","replays.sqlite",".env","apps/client/dist","node_modules/.vite","card_images"])expect(existsSync(join(a,excluded))).toBe(false);
  writeFileSync(join(a,"packages/example/src/index.ts"),"candidate");
  expect(readFileSync(join(a,"node_modules/@b5/example/src/index.ts"),"utf8")).toBe("candidate");
  expect(readFileSync(join(b,"packages/example/src/index.ts"),"utf8")).toBe("base");
  put("node_modules/example/index.js","new installed dependency");
  expect(readFileSync(join(a,"node_modules/example/index.js"),"utf8")).toBe("dependency");
  expect(verifyValidationDependencies(a).schema).toBe("b5.validation-workspace.v1");
  const shared=join(a,"node_modules/example/index.js");chmodSync(shared,0o644);writeFileSync(shared,"tampered");
  expect(()=>verifyValidationDependencies(b)).toThrow("modified");
 }finally{rmSync(dir,{recursive:true,force:true});}
});
