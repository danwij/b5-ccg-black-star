import { realpathSync as cliRealpath } from "node:fs";
import {ComputerGameCache,directoryBytes} from "./computer-game-cache";
import {setPriority,constants as osConstants} from "node:os";
import {readFileSync,writeFileSync,renameSync,mkdirSync,existsSync,readdirSync,unlinkSync,openSync,closeSync,statSync,statfsSync} from "node:fs";
import {resolve,join,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {resolveComputerProfile,type ComputerProfile} from "@b5/engine-kernel";
import {compareProfiles,type ProfileExperiment} from "./compare-computer-profiles";

export interface TuneConfig {
 schema:"b5.weight-tuning.v1"; workers?:number; playersPerGame?:2; stopAt?:string; cooldownMs?:number; evaluationCooldownMs?:number; maxOutputMB?:number; minimumFreeMB?:number; workerHeapMB?:number; seed:number; hours:number; evaluationMinutes:number;
 generations:number; seedsPerGeneration?:number; population:number; eliteFraction:number; smoothing:number; initialSigma:number; minimumSigma:number;
 dimensions:Array<{group:"actions"|"factors";key:string;min:number;max:number}>;
 initial:ComputerProfile; baseline:ComputerProfile; trainSeeds:number[]; heldOutSeeds:number[]; decks:string[];
 policy:"heuristic"|"native"; limit:number; budget:ProfileExperiment["budget"]; minimumCompletion:number;
}
interface Candidate {profile:ComputerProfile;score?:number|null;eligible?:boolean;report?:string}
interface Checkpoint {schema:"b5.weight-checkpoint.v1";fingerprint:string;config:TuneConfig;rng:number;generation:number;mean:number[];sigma:number[];population:Candidate[];best?:Candidate;phase:"train"|"held-out"|"complete";heldOutReport?:string;history:Array<{generation:number;eligible:number;best:number|null}>}
const hash=(value:string)=>createHash("sha256").update(value).digest("hex");
export function validateTuning(c:TuneConfig){
 if(c.playersPerGame!==undefined&&c.playersPerGame!==2)throw new Error("This tuning harness supports two-player games only.");
 if(c.workers!==undefined&&(!Number.isInteger(c.workers)||c.workers<1||c.workers>8))throw new Error("Worker count must be 1–4.");
 if(c.schema!=="b5.weight-tuning.v1"||!Number.isSafeInteger(c.seed)||![c.hours,c.evaluationMinutes,c.initialSigma,c.minimumSigma].every(v=>Number.isFinite(v)&&v>0)||c.minimumSigma>c.initialSigma||!Number.isInteger(c.generations)||c.generations<1||!Number.isInteger(c.population)||c.population<2||!(c.eliteFraction>0&&c.eliteFraction<=1)||!(c.smoothing>0&&c.smoothing<=1)||!(c.minimumCompletion>0&&c.minimumCompletion<=1))throw new Error("Invalid optimizer configuration.");
 if(c.seedsPerGeneration!==undefined&&(!Number.isInteger(c.seedsPerGeneration)||c.seedsPerGeneration<1||c.seedsPerGeneration>c.trainSeeds.length||c.generations*c.seedsPerGeneration<c.trainSeeds.length))throw new Error("Seed batches must cover the entire training pool within the configured generations.");
 if(c.stopAt!==undefined&&!Number.isFinite(Date.parse(c.stopAt)))throw new Error("Invalid stop deadline.");
 for(const value of [c.cooldownMs,c.evaluationCooldownMs,c.maxOutputMB,c.minimumFreeMB,c.workerHeapMB])if(value!==undefined&&(!Number.isFinite(value)||value<0))throw new Error("Invalid resource controls.");
 resolveComputerProfile(c.initial);resolveComputerProfile(c.baseline);
 if(!c.trainSeeds.length||!c.heldOutSeeds.length||[...c.trainSeeds,...c.heldOutSeeds].some(s=>!Number.isSafeInteger(s)||s<1||s>0xffffffff)||new Set([...c.trainSeeds,...c.heldOutSeeds]).size!==c.trainSeeds.length+c.heldOutSeeds.length)throw new Error("Training and held-out seeds must be nonempty, unique, disjoint positive 32-bit values.");
 if(!c.decks.length||new Set(c.decks).size!==c.decks.length||!c.dimensions.length||new Set(c.dimensions.map(d=>d.group+":"+d.key)).size!==c.dimensions.length||c.dimensions.some(d=>!["actions","factors"].includes(d.group)||!d.key||["__proto__","constructor","prototype"].includes(d.key)||!(d.min>0&&d.max>d.min&&d.max<=4)||!Number.isFinite(d.min)||!Number.isFinite(d.max)))throw new Error("Invalid search dimensions or decks.");
 if(!["heuristic","native"].includes(c.policy)||!Number.isInteger(c.limit)||c.limit<1||!Number.isInteger(c.budget.maxSteps)||c.budget.maxSteps<1||!Number.isFinite(c.budget.deadlineMs)||c.budget.deadlineMs<=0)throw new Error("Invalid game budget.");
 for(const d of c.dimensions){const value=c.initial[d.group][d.key]??1;if(value<d.min||value>d.max)throw new Error("Initial weights must lie inside search bounds.");}
}
/** Every candidate, including the incumbent, sees the same deterministic batch. */
export function trainingSeedsForGeneration(c:TuneConfig,generation:number):number[]{
 const count=c.seedsPerGeneration??c.trainSeeds.length;
 return Array.from({length:count},(_,i)=>c.trainSeeds[(generation*count+i)%c.trainSeeds.length]);
}
function uniform(state:{rng:number}){state.rng=(Math.imul(state.rng,1664525)+1013904223)>>>0;return (state.rng+0.5)/4294967296;}
export function sampleProfile(c:TuneConfig,state:{rng:number;mean:number[];sigma:number[]},id:string,center=false){
 const p=resolveComputerProfile(c.initial);p.id=id;p.revision=1;
 c.dimensions.forEach((d,i)=>{const z=center?0:Math.sqrt(-2*Math.log(uniform(state)))*Math.cos(2*Math.PI*uniform(state));p[d.group][d.key]=Math.max(d.min,Math.min(d.max,Math.exp(state.mean[i]+state.sigma[i]*z)));});return p;
}
/** Pair-average outcome improvement. Missing outcomes never masquerade as wins/losses. */
export function scoreEvaluation(result:Awaited<ReturnType<typeof compareProfiles>>,minimumCompletion:number){
 const games=result.games;
 if(!games.length||games.some(g=>g.failure||g.outcome==="failure"))return {eligible:false,score:null,completion:0,pairs:0};
 const value=(g:any)=>g.outcome==="win"?1:g.outcome==="shared-win"||g.outcome==="draw"?0.5:0;
 const candidates=games.filter(g=>g.variant==="candidate"),pairs:number[]=[];
 for(const g of candidates){const other=games.find(b=>b.variant==="baseline"&&b.seed===g.seed&&b.deck===g.deck&&b.reverseSeats===g.reverseSeats&&b.subjectSeat===g.subjectSeat);if(other?.finished&&g.finished)pairs.push(value(g)-value(other));}
 const completion=pairs.length/Math.max(1,candidates.length);
 return {eligible:completion>=minimumCompletion,score:completion>=minimumCompletion?pairs.reduce((a,b)=>a+b,0)/pairs.length:null,completion,pairs:pairs.length};
}
export function updateDistribution(c:TuneConfig,state:{mean:number[];sigma:number[]},elite:ComputerProfile[]){
 if(!elite.length)return;
 c.dimensions.forEach((d,i)=>{const values=elite.map(p=>Math.log(p[d.group][d.key]??1)),mean=values.reduce((a,b)=>a+b,0)/values.length;
  const sigma=Math.sqrt(values.reduce((sum,x)=>sum+(x-mean)**2,0)/values.length);
  state.mean[i]=(1-c.smoothing)*state.mean[i]+c.smoothing*mean;
  state.sigma[i]=Math.max(c.minimumSigma,(1-c.smoothing)*state.sigma[i]+c.smoothing*sigma);
 });
}
function sourcesFingerprint(){
 const files:string[]=[];
 const visit=(path:string)=>{for(const e of readdirSync(path,{withFileTypes:true})){const p=join(path,e.name);if(e.isDirectory())visit(p);else if(/\.(ts|json|mjs)$/.test(e.name))files.push(p);}};
 for(const path of ["packages/engine-kernel/src","packages/rules-api/src","packages/card-catalog/src","packages/card-behaviors/src","packages/rules-original/src","packages/formats/src","packages/rules-variants/src","tools/default-decks"])visit(path);
 if(existsSync("frozen-run.json"))for(const name of ["engine-kernel","rules-api","card-catalog","card-behaviors","rules-original","formats","rules-variants"])visit(`node_modules/@b5/${name}/src`);
 files.push("tools/import/src/tune-computer-weights.ts","tools/import/src/compare-computer-profiles.ts","tools/import/src/computer-player-smoke.ts","tools/import/src/computer-game-cache.ts","package-lock.json");
 return hash(files.sort().map(p=>p+":"+hash(readFileSync(p,"utf8"))).join("\n"));
}
/** Windows scanners/readers can briefly deny replacement even with a single writer. */
export function writeTuningJsonAtomic(path:string,data:unknown,platform:NodeJS.Platform=process.platform){
 const tmp=path+".tmp-"+process.pid;writeFileSync(tmp,JSON.stringify(data,null,2)+"\n");
 for(let attempt=0;;attempt++){
  try{renameSync(tmp,path);return;}
  catch(error){
   if(platform!=="win32" || !["EPERM","EACCES","EBUSY"].includes((error as NodeJS.ErrnoException).code??"") || attempt>=7)throw error;
   // Bounded to 450 ms total; retain the original destination on permanent failure.
   Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,Math.min(100,10*2**attempt));
  }
 }
}
const atomic=writeTuningJsonAtomic;
export async function runTuning(config:TuneConfig,output:string){
 validateTuning(config);output=resolve(output);mkdirSync(output,{recursive:true});
 const checkpointPath=join(output,"checkpoint.json"),lock=join(output,"run.lock");
 if(existsSync(lock)){const pid=Number(readFileSync(lock,"utf8"));let alive=true;try{process.kill(pid,0);}catch(e){if((e as NodeJS.ErrnoException).code==="ESRCH")alive=false;}if(alive)throw new Error("Another tuning process holds this directory lock.");unlinkSync(lock);}
 const fd=openSync(lock,"wx");writeFileSync(fd,String(process.pid));closeSync(fd);
 let stopping=false;const active=new Set<ReturnType<typeof spawn>>();
 const stop=()=>{stopping=true;for(const child of active)child.kill();};process.on("SIGINT",stop);process.on("SIGTERM",stop);
 try{
  const sources=sourcesFingerprint(),fingerprint=hash(JSON.stringify(config)+sources+process.version);
  let state:Checkpoint;
  if(existsSync(checkpointPath)){state=JSON.parse(readFileSync(checkpointPath,"utf8"));if(state.schema!=="b5.weight-checkpoint.v1"||state.fingerprint!==fingerprint)throw new Error("Checkpoint configuration, code, catalog or Node version changed. Use a new output directory.");}
  else{state={schema:"b5.weight-checkpoint.v1",fingerprint,config,rng:config.seed>>>0,generation:0,mean:config.dimensions.map(d=>Math.log(config.initial[d.group][d.key]??1)),sigma:config.dimensions.map(()=>config.initialSigma),population:[],phase:"train",history:[]};}
  const deadline=Math.min(Date.now()+config.hours*3600000,config.stopAt?Date.parse(config.stopAt):Infinity);
  const diskOkay=()=>{
   const bytes=directoryBytes(output);
   const disk=statfsSync(output);
   return bytes+((config.workers??1)+2)*8*1024*1024<(config.maxOutputMB??128)*1024*1024 && disk.bavail*disk.bsize>(config.minimumFreeMB??2048)*1024*1024;
  };
  const save=()=>atomic(checkpointPath,state);
  const evaluate=async(profile:ComputerProfile,split:"tuning"|"held-out",name:string)=>{
   if(stopping||Date.now()>=deadline)return undefined;
   if(!diskOkay())throw new Error("Output or free-disk limit reached; checkpoint retained.");
   if(sourcesFingerprint()!==sources)throw new Error("Sources changed during tuning; stop and use a new output directory.");
   const request=join(output,name+".request.json"),report=join(output,name+".json");
   const experiment:ProfileExperiment={schema:"b5.profile-experiment.v1",playersPerGame:2,candidate:profile,baseline:config.baseline,seeds:split==="tuning"?trainingSeedsForGeneration(config,state.generation):config.heldOutSeeds,decks:config.decks,policy:config.policy,limit:config.limit,budget:config.budget,split,recordCases:false,cooldownMs:config.cooldownMs};atomic(request,experiment);
   const remaining=Math.min(config.evaluationMinutes*60000,deadline-Date.now());
   const status=await new Promise<string>((done)=>{
    let timedOut=false, progressFailed=false;
    const child=spawn(process.execPath,[`--max-old-space-size=${config.workerHeapMB??1536}`,"--import","tsx",fileURLToPath(import.meta.url),"--evaluate",request,report,sources,String(config.maxOutputMB??128),String(config.minimumFreeMB??2048),String(config.workers??1)],{stdio:["ignore","ignore","inherit","ipc"],windowsHide:true});
    // Only the parent replaces shared progress; concurrent workers own separate files.
    child.on("message", (message: unknown) => {
     if (!message || typeof message !== "object" || !("kind" in message) || message.kind !== "progress" || !("data" in message)) return;
     try { atomic(join(output,"progress.json"),message.data); }
     catch (error) { progressFailed=true; console.error(error); child.kill(); }
    });
    active.add(child);
    if(child.pid)try{setPriority(child.pid,osConstants.priority.PRIORITY_BELOW_NORMAL);}catch{/* Resource limits still apply without priority privileges. */}
    const timer=setTimeout(()=>{timedOut=true;child.kill();},Math.max(1,remaining));
    child.once("error",()=>{clearTimeout(timer);active.delete(child);done("worker-error");});
    child.once("exit",code=>{clearTimeout(timer);active.delete(child);done(stopping?"interrupted":timedOut?"timeout":progressFailed?"worker-error":code===0?"ok":"worker-error");});
   });
   if(status!=="ok"){
    atomic(join(output,name+".failure.json"),{status,date:new Date().toISOString()});
    // Interrupted/time-limited evaluations are retryable, never scores used by selection.
    stop();return undefined;
   }
   if(sourcesFingerprint()!==sources)throw new Error("Sources changed while evaluating; result excluded.");
   if(!diskOkay())throw new Error("Output or free-disk limit reached; checkpoint retained.");
   const result=JSON.parse(readFileSync(report,"utf8")) as Awaited<ReturnType<typeof compareProfiles>>;
   const score=scoreEvaluation(result,config.minimumCompletion);
   console.log(JSON.stringify({generation:state.generation,name,split,...score}));
   return {profile,...score,report};
  };
  save();
  while(state.phase==="train"&&!stopping&&Date.now()<deadline){
   if(!state.population.length){state.population=Array.from({length:config.population},(_,i)=>({profile:i===0&&state.best?structuredClone(state.best.profile):sampleProfile(config,state,`${config.initial.id}-g${state.generation}-c${i}`,i===0)}));save();}
   const evaluateIndex=async(i:number)=>{
    const result=await evaluate(state.population[i].profile,"tuning",`g${state.generation}-c${i}`);if(!result)return;
    state.population[i]=result;save();
    const until=Math.min(deadline,Date.now()+(config.evaluationCooldownMs??0));
    while(!stopping&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,Math.min(1000,until-Date.now())));
   };
   // Populate the shared baseline once before candidate workers read it concurrently.
   if(state.population[0].score===undefined)await evaluateIndex(0);
   const pending=state.population.map((p,i)=>p.score===undefined?i:-1).filter(i=>i>=0);
   let cursor=0;
   const results=await Promise.allSettled(Array.from({length:Math.min(config.workers??1,pending.length)},async()=>{
    try{while(!stopping&&Date.now()<deadline&&cursor<pending.length)await evaluateIndex(pending[cursor++]);}
    catch(error){stop();throw error;}
   }));
   const failed=results.find(r=>r.status==="rejected");if(failed?.status==="rejected")throw failed.reason;
   if(state.population.some(p=>p.score===undefined))break;
   const elite=state.population.filter(p=>p.eligible).sort((a,b)=>b.score!-a.score!).slice(0,Math.max(1,Math.ceil(config.population*config.eliteFraction)));
   state.history.push({generation:state.generation,eligible:state.population.filter(p=>p.eligible).length,best:elite[0]?.score??null});
   if(!elite.length){save();throw new Error("No eligible candidates: inspect failures/completion and increase the game limit before a fresh run.");}
   // Scores from different seed batches are not directly comparable. The incumbent
   // was reevaluated with this population; retain the current batch winner.
   state.best=elite[0];
   updateDistribution(config,state,elite.map(p=>p.profile));state.generation++;state.population=[];
   if(state.generation>=config.generations)state.phase="held-out";save();
  }
  if(state.phase==="held-out"&&!stopping&&state.best){
   const result=await evaluate(state.best.profile,"held-out","held-out-final");
   if(result){state.heldOutReport=result.report;state.phase="complete";atomic(join(output,"candidate-profile.json"),state.best.profile);save();}
  }
  save();console.log(JSON.stringify({output,phase:state.phase,generation:state.generation,bestTrainingScore:state.best?.score,resumable:state.phase!=="complete"}));
  return state;
 }finally{process.off("SIGINT",stop);process.off("SIGTERM",stop);await Promise.all([...active].map(child=>new Promise<void>(done=>{child.once("close",()=>done());child.kill();})));unlinkSync(lock);}
}
if(process.argv[1]&&cliRealpath(resolve(process.argv[1])) === cliRealpath(fileURLToPath(import.meta.url))){
 if(process.argv[2]==="--evaluate"){
  const startedAt=Date.now();const config=JSON.parse(readFileSync(process.argv[3],"utf8"));const cache=process.argv[5]?new ComputerGameCache(dirname(process.argv[4]),process.argv[5]+process.version,Number(process.argv[6])*1024*1024,Number(process.argv[7])*1024*1024,(Number(process.argv[8]??1)+2)*8*1024*1024):undefined;const result=await compareProfiles(config,progress=>{const data={...progress,evaluation:process.argv[4],updatedAt:new Date().toISOString()};atomic(process.argv[4]+".progress.json",data);if(process.send)process.send({kind:"progress",data});else atomic(join(dirname(process.argv[4]),"progress.json"),data);},cache);const report={...result,worker:{pid:process.pid,startedAt,completedAt:Date.now()}};const encoded=JSON.stringify(report);if(Buffer.byteLength(encoded)>8*1024*1024)throw new Error("Evaluation report exceeds 8 MiB; refusing unbounded output.");atomic(process.argv[4],report);if(process.connected)process.disconnect();
 }else{
  const config=JSON.parse(readFileSync(process.argv[2],"utf8"));await runTuning(config,process.argv[3]??"tools/import/out/weight-tuning");
 }
}
