import { realpathSync as cliRealpath } from "node:fs";
import {readFileSync,writeFileSync,mkdirSync} from "node:fs";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {ComputerGameCache,digest} from "./computer-game-cache";
import {catalogMap} from "@b5/card-catalog";
import {HeuristicAgent,NativePlanningAgent,resolveComputerProfile,runSeatAgents,type ComputerProfile} from "@b5/engine-kernel";
import type {DecisionAgent} from "@b5/rules-api";
import {createComputerSmokeMatch} from "./computer-player-smoke";

export function outcomeForSeat(game:{failure?:string;finished:boolean;winners:Array<{seatId:string}>},seat:string){
 return game.failure?"failure":!game.finished?"incomplete":game.winners.some(w=>w.seatId===seat)?(game.winners.length>1?"shared-win":"win"):game.winners.length?"loss":"draw";
}

type Input=Parameters<DecisionAgent["decide"]>[0];
export interface ProfileExperiment {
 schema:"b5.profile-experiment.v1"; playersPerGame?:2; seeds:number[]; decks:string[]; limit:number;
 candidate:ComputerProfile; baseline:ComputerProfile;
 policy:"heuristic"|"native"; budget:{maxSteps:number;deadlineMs:number};
 split:"tuning"|"held-out";
 recordCases?:boolean;
 cooldownMs?:number;
}
export async function compareProfiles(config:ProfileExperiment,onGame?:(progress:{completed:number;key:string;outcome:string;reused:boolean})=>void,cache?:ComputerGameCache){
 if(config.playersPerGame!==undefined&&config.playersPerGame!==2)throw new Error("This experiment harness supports two-player games only.");
 if(config.schema!=="b5.profile-experiment.v1"||!config.seeds.length||config.seeds.some(s=>!Number.isSafeInteger(s))||!config.decks.length||!Number.isInteger(config.limit)||config.limit<1||!["heuristic","native"].includes(config.policy)||!["tuning","held-out"].includes(config.split)||!Number.isInteger(config.budget.maxSteps)||config.budget.maxSteps<1||!Number.isFinite(config.budget.deadlineMs)||config.budget.deadlineMs<=0)throw new Error("Invalid profile experiment.");
 if(cache&&config.recordCases!==false)throw new Error("Game reuse requires recordCases:false.");
 const candidate=resolveComputerProfile(config.candidate),baseline=resolveComputerProfile(config.baseline),catalog=catalogMap();
 let simulatedGames=0,reusedGames=0;
 const cases:Array<{key:string;input:Input}>=[],games:any[]=[];
 const create=(profile:ComputerProfile)=>config.policy==="native"?new NativePlanningAgent(catalog.values(),profile):new HeuristicAgent(catalog.values(),profile);
 for(const seed of config.seeds)for(const deck of config.decks)for(const reverseSeats of [false,true])for(const subjectSeat of ["human","narn"])for(const variant of ["baseline","candidate"]){
  const key=JSON.stringify({seed,deck,reverseSeats,subjectSeat,variant});
  // Both baseline controllers are identical regardless of which seat is being scored.
  // Reuse that simulation, then derive each seat's outcome from its winners. Never cross splits/budgets.
  const cacheKey={seed,deck,reverseSeats,subjectSeat:variant==="baseline"?"both":subjectSeat,variant,split:config.split,policy:config.policy,limit:config.limit,budget:config.budget,baseline,...(variant==="candidate"?{candidate}:{})};
  const prior=cache?.read(cacheKey);
  if(prior){const game={...prior,key,subjectSeat,outcome:outcomeForSeat(prior,subjectSeat)};games.push(game);reusedGames++;onGame?.({completed:games.length,key,outcome:game.outcome,reused:true});continue;}
  const engine=createComputerSmokeMatch(seed,{opponentDeckId:deck,reverseSeats});
  const agents:Record<string,DecisionAgent>={};let calls=0,totalMs=0,maxMs=0,acceptedCommands=0,rejectedCommands=0;
  const actionCounts:Record<string,number>={};
  const commandTrace=createHash("sha256");
  const encountered:Record<string,Set<string>>={human:new Set(),narn:new Set()};
  const apply=engine.apply.bind(engine);engine.apply=(seat,command)=>{const result=apply(seat,command);commandTrace.update(JSON.stringify({seat,command,ok:result.ok}));if(result.ok)acceptedCommands++;else rejectedCommands++;return result;};
  for(const seat of ["human","narn"]){
   const agent=create(seat===subjectSeat&&variant==="candidate"?candidate:baseline);
   agents[seat]={agentType:agent.agentType,agentVersion:agent.agentVersion,decide:async input=>{
    for(const card of [...input.observation.hand,...input.observation.cards])if(card.ownerSeat===seat&&!card.hidden&&card.definitionId)encountered[seat].add(card.definitionId);
    if(config.recordCases!==false&&seat===subjectSeat&&variant==="baseline")cases.push({key:`${key}:${input.observation.version}`,input:structuredClone(input)});
    const start=performance.now();try{const choice=await agent.decide(input);
     const ids=choice.command.args.optionIds as string[];
     for(const id of ids??[]){const key=seat+":"+(input.decision?.kind==="action"?id.split(":")[0]:input.decision?.kind??"unknown");actionCounts[key]=(actionCounts[key]??0)+1;}
     return choice;}finally{const elapsed=performance.now()-start;calls++;totalMs+=elapsed;maxMs=Math.max(maxMs,elapsed);}
   }};
  }
  let run:Awaited<ReturnType<typeof runSeatAgents>>|undefined,failure:string|undefined;
  try{run=await runSeatAgents(engine,agents,config.budget,config.limit);}catch(error){failure=String(error);}
  const winners=engine.state.winners,finished=engine.state.status==="finished";
  games.push({key,simulationId:digest(cacheKey),seed,deck,reverseSeats,subjectSeat,variant,run,failure,finished,winners,turn:engine.state.turn,
   outcome:outcomeForSeat({failure,finished,winners},subjectSeat),
   commandTraceHash:commandTrace.digest("hex"),latency:{calls,totalMs,maxMs},acceptedCommands,rejectedCommands,actionCounts,cardExposure:Object.fromEntries(Object.entries(encountered).map(([seat,ids])=>[seat,[...ids].sort()]))});
  cache?.write(cacheKey,games[games.length-1]);simulatedGames++;
  onGame?.({completed:games.length,key,outcome:games[games.length-1].outcome,reused:false});
  if(config.cooldownMs)await new Promise(resolve=>setTimeout(resolve,config.cooldownMs));
 }
 const summary=Object.fromEntries(["baseline","candidate"].map(variant=>[variant,Object.fromEntries(["win","shared-win","loss","draw","incomplete","failure"].map(outcome=>[outcome,games.filter(g=>g.variant===variant&&g.outcome===outcome).length]))]));
 const sources=["packages/engine-kernel/src/heuristic-agent.ts","packages/engine-kernel/src/computer-profile.ts","packages/engine-kernel/src/native-planning-agent.ts","packages/engine-kernel/src/engine.ts","tools/import/src/compare-computer-profiles.ts","tools/default-decks/seed.json"];
 return {schema:"b5.profile-results.v1",config:{...config,playersPerGame:2 as const,candidate,baseline},provenance:{node:process.version,agentVersion:create(candidate).agentVersion,sources:Object.fromEntries(sources.map(path=>[path,createHash("sha256").update(readFileSync(path)).digest("hex")])),catalogHash:createHash("sha256").update(JSON.stringify([...catalog.values()])).digest("hex")},execution:{simulatedGames,reusedGames,latencyIncludesCachedMeasurements:reusedGames>0},summary,games,cases,
 interpretation:"Two-player evidence only; not validated for 3–11 players or changing faction lineups. Paired starting seeds, deck assignments and faction orders. Incomplete games are not losses. Style presets are experimental, not calibrated difficulty levels. Decision cases contain seat-authorized inputs, not authoritative snapshots."};
}
export async function compareDecisionCases(cases:Array<{key:string;input:Input}>,baseline:ComputerProfile,candidate:ComputerProfile,policy:"heuristic"|"native"="heuristic"){
 const definitions=catalogMap().values(),cards=[...definitions];
 const create=(profile:ComputerProfile)=>policy==="native"?new NativePlanningAgent(cards,profile):new HeuristicAgent(cards,profile);
 const a=create(baseline),b=create(candidate),rows=[];
 for(const item of cases){const before=await a.decide(structuredClone(item.input)),after=await b.decide(structuredClone(item.input));rows.push({key:item.key,before:before.command.args.optionIds,after:after.command.args.optionIds,changed:JSON.stringify(before.command.args.optionIds)!==JSON.stringify(after.command.args.optionIds)});}
 return rows;
}
if(process.argv[1]&&cliRealpath(resolve(process.argv[1])) === cliRealpath(fileURLToPath(import.meta.url))){
 const config=JSON.parse(readFileSync(process.argv[2],"utf8")) as ProfileExperiment;
 if(process.argv[4]){
  const prior=JSON.parse(readFileSync(process.argv[4],"utf8"));
  const rows=await compareDecisionCases(prior.cases,config.baseline,config.candidate,config.policy);
  const output=resolve(process.argv[3]);mkdirSync(dirname(output),{recursive:true});writeFileSync(output,JSON.stringify({config,rows,interpretation:"Changed choices are not proof of improved outcomes. Replay uses the current catalog and policy implementation."},null,2)+"\n");
  console.log(JSON.stringify({output,cases:rows.length,changed:rows.filter(r=>r.changed).length}));
 }else{
 const output=resolve(process.argv[3]??"tools/import/out/profile-comparison.json");
 const result=await compareProfiles(config,progress=>console.error(JSON.stringify(progress)));mkdirSync(dirname(output),{recursive:true});writeFileSync(output,JSON.stringify(result,null,2)+"\n");
 console.log(JSON.stringify({output,summary:result.summary}));if(result.games.some(g=>g.failure))process.exitCode=1;
 }
}
