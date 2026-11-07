import {spawn} from "node:child_process";
import {existsSync,mkdirSync,readFileSync,writeFileSync,openSync,closeSync} from "node:fs";
import {resolve,join,dirname} from "node:path";
import {createHash} from "node:crypto";
import {trainingLineage} from "./training-lineage.mjs";

// A bounded end-to-end pilot. Each stage retains its own reproducible artifacts.
const root=process.cwd(), configPath=resolve(process.argv[2]??"tools/import/player-training.one-hour.json");
const output=resolve(process.argv[3]??`.b5-experiments/computer-training/one-hour-${new Date().toISOString().replaceAll(/[:.]/g,"-")}`);
const minutes=Number(process.argv[4]??60);
const previous=process.argv[5]?resolve(process.argv[5]):undefined;
const prefix=process.argv[6]??(previous?"hour-v2":"hour-v1");
const runtimeRoot=previous?join(previous,"source"):root;
if(previous){
 const frozen=JSON.parse(readFileSync(join(runtimeRoot,"frozen-run.json"),"utf8"));
 for(const item of frozen.files)if(createHash("sha256").update(readFileSync(join(runtimeRoot,item.path))).digest("hex")!==item.hash)throw new Error("Previous frozen runtime was modified.");
}
if(!Number.isFinite(minutes)||minutes<=0||minutes>1440)throw new Error("Use a positive time budget up to 1440 minutes.");
if(existsSync(output))throw new Error("Use a fresh pilot output directory.");
const python=process.env.B5_TRAINING_PYTHON??join(root,".b5-training-venv",process.platform==="win32"?"Scripts/python.exe":"bin/python");
if(!existsSync(python))throw new Error("Set up the training Python environment first, or set B5_TRAINING_PYTHON.");
const config=JSON.parse(readFileSync(configPath,"utf8"));
const lineage=previous?trainingLineage(previous,config):undefined;
if(!/^[a-z0-9][a-z0-9._-]{0,58}$/.test(prefix))throw new Error("Use a short lowercase model version prefix.");
mkdirSync(dirname(output),{recursive:true});mkdirSync(output);
const temporary=join(output,"temp");mkdirSync(temporary);
for(const name of ["run-computer-training.mjs","training-lineage.mjs"])writeFileSync(join(output,name),readFileSync(join(root,"tools/import/src",name)));
// Keep the exact trainer used with this pilot even when collecting from an older frozen runtime.
const trainer=join(output,"fit-computer-player.py");writeFileSync(trainer,readFileSync(join(root,"tools/import/src/fit-computer-player.py")));
writeFileSync(join(output,"config.json"),JSON.stringify(config,null,2)+"\n");
const startedAt=Date.now(),deadline=startedAt+minutes*60000;
const report={schema:"b5.bounded-training-pilot.v1",startedAt:new Date(startedAt).toISOString(),stopAt:new Date(deadline).toISOString(),minutes,config,previousCollection:previous,previousCollections:lineage?.collections,modelPrefix:prefix,phases:[],status:"running"};
const save=()=>writeFileSync(join(output,"pilot.json"),JSON.stringify({...report,updatedAt:new Date().toISOString(),elapsedSeconds:(Date.now()-startedAt)/1000},null,2)+"\n");
save();
async function stage(name,command,args,cwd,stageDeadline=deadline){
 if(Date.now()>=stageDeadline)return false;
 const entry={name,startedAt:new Date().toISOString(),deadline:new Date(stageDeadline).toISOString(),status:"running"};report.phases.push(entry);save();
 console.log(JSON.stringify({phase:name,deadline:entry.deadline,output}));
 const log=openSync(join(output,name+".log"),"wx");
 const child=spawn(command,args,{cwd,windowsHide:true,stdio:["ignore",log,log],env:{...process.env,TEMP:temporary,TMP:temporary,TMPDIR:temporary,B5_TRAINING_STOP_AT:new Date(stageDeadline).toISOString()}});
 // Match supervisors enforce their deadlines and retain checkpoint/profile metadata.
 // The standalone fitter has no match workers and can be terminated directly.
 const timer=name==="fit"?setTimeout(()=>child.kill(),Math.max(1,stageDeadline-Date.now())):undefined;
 const code=await new Promise((done,reject)=>{child.once("error",reject);child.once("close",done);}).finally(()=>{clearTimeout(timer);closeSync(log);});
 entry.finishedAt=new Date().toISOString();entry.exitCode=code;entry.status=code===0?"complete":Date.now()>=stageDeadline||code===2?"budget-stop":"failed";save();
 if(entry.status==="failed")throw new Error(`${name} failed; inspect ${join(output,name+".log")}`);
 return entry.status==="complete";
}
try{
 if(!await stage("preflight",python,["-c","import xgboost, sklearn; print(xgboost.__version__, sklearn.__version__)"],root))throw new Error("Training environment preflight did not complete.");
 const collection=join(output,"collection"),source=join(collection,"source"),savedConfig=join(output,"config.json"),models=join(output,"models");
 // Reserve the final third of the budget for fitting and held-out evaluation.
 const collectionDeadline=Math.min(deadline,startedAt+minutes*40000);
 if(!await stage("collect",process.execPath,["--import","tsx",join(runtimeRoot,"tools/import/src/train-computer-player.ts"),"collect",savedConfig,collection],runtimeRoot,collectionDeadline)){
  report.status="budget-stop";report.note="Collection retained for explicit resume. Fitting requires a completed collection; no partial dataset was silently promoted.";
 }else if(!await stage("fit",python,[trainer,collection,models,"--id",prefix,...(lineage?.collections??[]).flatMap(path=>["--previous",path])],source))report.status="budget-stop";
 else {
  report.status="running";
  const candidates=previous?[{name:"xgboost",path:join(models,`${prefix}-xgboost.json`)}]:["decision-tree","xgboost"].map(name=>({name,path:join(models,`${prefix}-${name}.json`)}));
  if(previous){
   const copy=join(output,"previous-xgboost.json");writeFileSync(copy,readFileSync(lineage.modelPath));
   candidates.push({name:"previous-xgboost",path:copy});
  }
  for(const candidate of candidates){
   if(!await stage(`evaluate-${candidate.name}`,process.execPath,["--import","tsx",join(source,"tools/import/src/train-computer-player.ts"),"evaluate",savedConfig,candidate.path,join(output,`evaluation-${candidate.name}`)],source)){report.status="budget-stop";break;}
  }
  if(report.status==="running")report.status="complete";
 }
}catch(error){report.status="failed";report.error=String(error);process.exitCode=1;}
finally{report.finishedAt=new Date().toISOString();save();console.log(JSON.stringify({output,status:report.status,elapsedMinutes:(Date.now()-startedAt)/60000}));}
