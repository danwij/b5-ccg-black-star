import { realpathSync as cliRealpath } from "node:fs";
import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync,writeFileSync,mkdirSync} from "node:fs";
import {resolve,join,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {cpus,totalmem,setPriority,constants} from "node:os";
import {Session} from "node:inspector/promises";

export interface Job {seed:number;deck:string;reverseSeats:boolean}
export interface Config {scheduler?:"dynamic"|"static";playersPerGame?:2;jobs:Job[];limit:number;budget:{maxSteps:number;deadlineMs:number};cooldownMs:number;order:number[];timeoutSeconds:number;heapMB:number}
const hash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const percentile=(values:number[],p:number)=>[...values].sort((a,b)=>a-b)[Math.max(0,Math.ceil(values.length*p)-1)]??0;

/** Request work only after the previous game has been checkpointed. */
async function* workerJobs(config:Config,queued:boolean):AsyncGenerator<Job> {
 if(!queued){yield* config.jobs;return;}
 while(true){
  const job=await new Promise<Job|null>((resolve,reject)=>{
   const onDisconnect=()=>{process.off("message",onMessage);reject(new Error("Benchmark parent disconnected."));};
   const onMessage=(message:unknown)=>{
    process.off("disconnect",onDisconnect);
    if(!message||typeof message!=="object"||!("job" in message)){reject(new Error("Invalid benchmark job message."));return;}
    resolve((message as {job:Job|null}).job);
   };
   process.once("disconnect",onDisconnect);process.once("message",onMessage);
   process.send!({type:"ready"});
  });
  if(job===null)return;
  yield job;
 }
}

async function worker(config:Config,output:string,profile:boolean,queued=false){
 const {catalogMap}=await import("@b5/card-catalog");
 const {HeuristicAgent,runSeatAgents}=await import("@b5/engine-kernel");
 const {createComputerSmokeMatch}=await import("./computer-player-smoke");
 const session=profile?new Session():undefined;
 if(session){session.connect();await session.post("Profiler.enable");await session.post("Profiler.start");}
 writeFileSync(output,JSON.stringify({games:[],peakRssMB:process.resourceUsage().maxRSS/1024}));
 const games=[];
 for await(const job of workerJobs(config,queued)){
  // Cool down between actual games, never after a worker's final game.
  if(games.length&&config.cooldownMs)await new Promise(resolve=>setTimeout(resolve,config.cooldownMs));
  const began=performance.now(),cpu=process.cpuUsage(),trace=createHash("sha256");
  const engine=createComputerSmokeMatch(job.seed,{opponentDeckId:job.deck,reverseSeats:job.reverseSeats});
  const timing={project:0,apply:0,decide:0};const decisionMs:number[]=[];let rejected=0;
  const project=engine.project.bind(engine),apply=engine.apply.bind(engine);
  engine.project=(seat)=>{const start=performance.now();try{return project(seat);}finally{timing.project+=performance.now()-start;}};
  engine.apply=(seat,command)=>{const start=performance.now();try{const result=apply(seat,command);trace.update(JSON.stringify({seat,command,ok:result.ok}));if(!result.ok)rejected++;return result;}finally{timing.apply+=performance.now()-start;}};
  const agents=Object.fromEntries(["human","narn"].map(seat=>{
   const agent=new HeuristicAgent(catalogMap().values());
   return [seat,{agentType:agent.agentType,agentVersion:agent.agentVersion,decide:async(input:Parameters<typeof agent.decide>[0])=>{const start=performance.now();try{return await agent.decide(input);}finally{const elapsed=performance.now()-start;timing.decide+=elapsed;decisionMs.push(elapsed);}}}];
  }));
  let run,failure;try{run=await runSeatAgents(engine,agents,config.budget,config.limit);}catch(error){failure=String(error);}
  const elapsedMs=performance.now()-began,usage=process.cpuUsage(cpu);
  const game={job,run,failure,rejected,elapsedMs,cpuMs:(usage.user+usage.system)/1000,timing,decisionMs,trace:trace.digest("hex"),stateHash:hash(engine.state),turn:engine.state.turn,winners:engine.state.winners};
  games.push(game);writeFileSync(output,JSON.stringify({games,peakRssMB:process.resourceUsage().maxRSS/1024}));
  console.error(JSON.stringify({completed:games.length,job,elapsedMs,reason:run?.reason,failure}));
 }
 if(session){const {profile:cpuProfile}=await session.post("Profiler.stop");session.disconnect();
  const nodes=new Map(cpuProfile.nodes.map(n=>[n.id,n]));const times=new Map<number,number>();
  cpuProfile.samples?.forEach((id,i)=>times.set(id,(times.get(id)??0)+(cpuProfile.timeDeltas?.[i]??0)));
  const hot=[...times].map(([id,us])=>({function:nodes.get(id)?.callFrame.functionName,url:nodes.get(id)?.callFrame.url,line:(nodes.get(id)?.callFrame.lineNumber??0)+1,ms:us/1000})).sort((a,b)=>b.ms-a.ms);
  writeFileSync(output+".hot.json",JSON.stringify(hot,null,2));
 }
}

export async function benchmarkWorkers(config:Config,output:string){
 if(config.playersPerGame!==undefined&&config.playersPerGame!==2)throw new Error("This benchmark supports two-player games only.");
 if(config.scheduler!==undefined&&!["static","dynamic"].includes(config.scheduler))throw new Error("Invalid worker scheduler.");
 if(!config.jobs.length||!config.order.length||config.order.some(n=>!Number.isInteger(n)||n<1||n>8)||!Number.isInteger(config.limit)||config.limit<1||config.timeoutSeconds<=0||config.cooldownMs<0||config.heapMB<128)throw new Error("Invalid worker benchmark configuration.");
 mkdirSync(output,{recursive:true});const rounds:any[]=[];
 const active=new Set<ReturnType<typeof spawn>>();
 let stopping=false;
 const stop=()=>{stopping=true;for(const child of active)child.kill();};
 process.on("SIGINT",stop);process.on("SIGTERM",stop);
 try{for(let round=0;round<config.order.length;round++){
  if(stopping)throw new Error("Worker benchmark stopped.");
  const concurrency=config.order[round],started=performance.now(),queued=config.scheduler==="dynamic";
  let cursor=0;
  const outputs=await Promise.all(Array.from({length:Math.min(concurrency,config.jobs.length)},async(_,index)=>{
   const request=join(output,`r${round}-w${index}.request.json`),report=join(output,`r${round}-w${index}.json`);
   writeFileSync(request,JSON.stringify({...config,jobs:queued?[]:config.jobs.filter((_,i)=>i%concurrency===index)}));
   await new Promise<void>((done,reject)=>{
    const child=spawn(process.execPath,[`--max-old-space-size=${config.heapMB}`,"--import","tsx",fileURLToPath(import.meta.url),queued?"--queue-worker":"--worker",request,report],{stdio:["ignore","ignore","inherit",...(queued?["ipc" as const]:[])],windowsHide:true});active.add(child);
    if(queued)child.on("message",message=>{
     if(stopping)return;
     if(!message||typeof message!=="object"||!("type" in message)||message.type!=="ready"){child.kill();reject(new Error("Invalid worker queue request."));return;}
     child.send({job:cursor<config.jobs.length?config.jobs[cursor++]:null},error=>{if(error){child.kill();reject(error);}});
    });
    if(child.pid)try{setPriority(child.pid,constants.priority.PRIORITY_BELOW_NORMAL);}catch{}
    const timer=setTimeout(()=>{child.kill();reject(new Error("Worker benchmark timeout."));},config.timeoutSeconds*1000);
    child.once("error",error=>{clearTimeout(timer);active.delete(child);reject(error);});
    child.once("exit",code=>{clearTimeout(timer);active.delete(child);code===0?done():reject(new Error(`Worker exited ${code}`));});
   });return JSON.parse(readFileSync(report,"utf8"));
  }));
  const games=outputs.flatMap(o=>o.games).sort((a,b)=>JSON.stringify(a.job).localeCompare(JSON.stringify(b.job)));
  const expected=config.jobs.map(job=>JSON.stringify(job)).sort();
  if(JSON.stringify(games.map(g=>JSON.stringify(g.job)).sort())!==JSON.stringify(expected))throw new Error("Worker reports do not cover the requested jobs exactly once.");
  const decisionMs=games.flatMap(g=>g.decisionMs);
  const signatures=games.map(g=>hash({job:g.job,run:g.run,failure:g.failure,rejected:g.rejected,trace:g.trace,state:g.stateHash}));
  const result={round,concurrency,scheduler:queued?"dynamic":"static",workerCount:outputs.length,elapsedMs:performance.now()-started,peakRssUpperBoundMB:outputs.reduce((sum,o)=>sum+o.peakRssMB,0),cpuMs:games.reduce((sum,g)=>sum+g.cpuMs,0),decisions:decisionMs.length,decisionP95Ms:percentile(decisionMs,.95),decisionMaxMs:Math.max(0,...decisionMs),failures:games.filter(g=>g.failure||g.rejected).length,finished:games.filter(g=>g.run?.reason==="finished").length,samePlayAsFirst:!round||JSON.stringify(signatures)===JSON.stringify(rounds[0].signatures),signatures};
  rounds.push(result);writeFileSync(join(output,"summary.json"),JSON.stringify({config,scope:{playersPerGame:2,targetPlayerRange:[2,11],multiplayerValidated:false},environment:{node:process.version,cpu:cpus()[0]?.model,logicalCpus:cpus().length,totalMemoryGB:totalmem()/1024**3},rounds,interpretation:"Cold worker startup included; uncached games. Memory is the sum of worker high-water RSS, an upper bound, excluding parent/esbuild. Decision-limited runs measure throughput, not playing strength."},null,2));
  console.log(JSON.stringify(result));
 }}finally{
  const closed=[...active].map(child=>new Promise<void>(resolve=>child.once("close",()=>resolve())));
  stop();await Promise.all(closed);process.off("SIGINT",stop);process.off("SIGTERM",stop);
 }
 return rounds;
}
if(process.argv[1]&&cliRealpath(resolve(process.argv[1])) === cliRealpath(fileURLToPath(import.meta.url))){
 if(["--worker","--queue-worker"].includes(process.argv[2])){
  await worker(JSON.parse(readFileSync(process.argv[3],"utf8")),resolve(process.argv[4]),process.argv[5]==="--profile",process.argv[2]==="--queue-worker");
  if(process.connected)process.disconnect();
 }
 else await benchmarkWorkers(JSON.parse(readFileSync(process.argv[2],"utf8")),resolve(process.argv[3]));
}
