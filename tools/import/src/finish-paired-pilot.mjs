import {spawn} from "node:child_process";
import {readFileSync,writeFileSync,mkdirSync,existsSync,openSync,closeSync} from "node:fs";
import {resolve,join} from "node:path";
import {fileURLToPath} from "node:url";

const root=process.cwd(),directory=resolve(process.argv[2]);
const run=JSON.parse(readFileSync(join(directory,"run.json"),"utf8")),config=run.config;
const resume=process.argv.includes("--resume"),minutesIndex=process.argv.indexOf("--minutes");
const minutes=minutesIndex<0?240:Number(process.argv[minutesIndex+1]);
if(!Number.isFinite(minutes)||minutes<=0||minutes>240)throw new Error("Use a time budget of at most 240 minutes.");
const deadline=(resume?Date.now():Date.parse(run.startedAt))+minutes*60000;
const report={schema:"b5.paired-pilot-workflow.v1",status:"waiting-continuations",startedAt:run.startedAt,resumedAt:resume?new Date().toISOString():undefined,stopAt:new Date(deadline).toISOString(),phases:[]};
const path=join(directory,"workflow.json");
if(existsSync(path)){
 const previous=JSON.parse(readFileSync(path,"utf8"));
 if(!resume||!["failed","budget-stop"].includes(previous.status))throw new Error("Resume only a stopped/failed workflow.");
 if(previous.phases?.some(p=>p.name==="fit"))throw new Error("This resume path requires collection to have stopped before fitting.");
}
const invocation=join(directory,`workflow-attempt-${Date.now()}`);mkdirSync(invocation);
if(existsSync(path))writeFileSync(join(invocation,"previous-workflow.json"),readFileSync(path));
writeFileSync(join(invocation,"finish-paired-pilot.mjs"),readFileSync(fileURLToPath(import.meta.url)));
const scripts=join(directory,"trainer");mkdirSync(scripts,{recursive:true});
for(const name of ["fit-paired-continuations.py","fit-computer-player.py","finish-paired-pilot.mjs"])if(!existsSync(join(scripts,name)))writeFileSync(join(scripts,name),readFileSync(join(root,"tools/import/src",name)));
const temp=join(directory,"temp");mkdirSync(temp,{recursive:true});
const save=()=>writeFileSync(path,JSON.stringify({...report,updatedAt:new Date().toISOString()},null,2)+"\n");
save();
async function stage(name,command,args,cwd){
 if(Date.now()>=deadline)throw new Error("Four-hour experiment budget exhausted.");
 const item={name,status:"running",startedAt:new Date().toISOString()};report.phases.push(item);report.status=name;save();
 const log=openSync(join(invocation,name+".log"),"wx");item.log=join(invocation,name+".log");
 const child=spawn(command,args,{cwd,windowsHide:true,stdio:["ignore",log,log],env:{...process.env,TEMP:temp,TMP:temp,TMPDIR:temp,B5_TRAINING_STOP_AT:new Date(deadline).toISOString()}});
 const timer=name==="fit"?setTimeout(()=>child.kill(),Math.max(1,deadline-Date.now())):undefined;
 const code=await new Promise((done,reject)=>{child.once("error",reject);child.once("close",done);}).finally(()=>{clearTimeout(timer);closeSync(log);});
 item.exitCode=code;item.finishedAt=new Date().toISOString();item.status=code===0?"complete":code===2?"incomplete":"failed";save();return code;
}
try{
 if(resume){
  writeFileSync(join(directory,"resume-config.json"),JSON.stringify(config,null,2)+"\n");
  const result=await stage("continuations",process.execPath,["--import","tsx",join(root,"tools/import/src/paired-continuations.ts"),join(directory,"resume-config.json"),directory,"--resume","--retry-timeouts"],root);
  if(result!==0)throw new Error("Resumed continuations stopped; inspect the continuation log and summary.");
 }
 for(;;){
  const summary=JSON.parse(readFileSync(join(directory,"summary.json"),"utf8"));
  if(summary.status==="complete")break;
  if(summary.status==="stopped")throw new Error(summary.error??"Paired continuation collection stopped.");
  if(Date.now()>=deadline)throw new Error("Experiment budget exhausted while waiting for continuations.");
  await new Promise(done=>setTimeout(done,5000));
 }
 const python=process.env.B5_TRAINING_PYTHON??join(root,".b5-training-venv",process.platform==="win32"?"Scripts/python.exe":"bin/python"),models=join(directory,"models");
 const fit=await stage("fit",python,[join(scripts,"fit-paired-continuations.py"),directory,models,"--id",config.id],directory);
 if(fit===2){report.status="complete-insufficient-signal";report.note="Paired data did not meet the completion or non-tied preference gates. Inspect fit-report.json. No model was fabricated or promoted.";}
 else if(fit!==0)throw new Error("Paired model fitting failed; inspect fit.log.");
 else{
  const source=join(directory,"source"),player=join(models,config.id+"-xgboost.json");
  if(await stage("verify",process.execPath,["--import","tsx",join(source,"tools/import/src/install-computer-player.ts"),"--verify",player],source)!==0)throw new Error("Portable model verification failed.");
  const evaluation={schema:"b5.player-training.v1",trainSeeds:config.trainSeeds,validationSeeds:config.validationSeeds,heldOutSeeds:config.heldOutSeeds,lineups:config.lineups,rotations:[0],limit:config.rolloutLimit,timeoutSeconds:config.timeoutSeconds,exploration:.2,budget:{maxSteps:1,deadlineMs:1000}};
  const evaluationConfig=join(directory,"evaluation-config.json");writeFileSync(evaluationConfig,JSON.stringify(evaluation,null,2)+"\n");
  const result=await stage("evaluate",process.execPath,["--import","tsx",join(source,"tools/import/src/train-computer-player.ts"),"evaluate",evaluationConfig,player,join(directory,"evaluation")],source);
  report.status=result===0?"complete":result===2?"budget-stop":"failed";
 }
}catch(error){report.status=String(error).includes("budget exhausted")?"budget-stop":"failed";report.error=String(error);process.exitCode=report.status==="budget-stop"?2:1;}
finally{report.finishedAt=new Date().toISOString();save();console.log(JSON.stringify(report));}
