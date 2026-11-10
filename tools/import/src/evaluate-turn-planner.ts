import {readFileSync,writeFileSync,appendFileSync,mkdirSync,existsSync} from "node:fs";
import {createHash} from "node:crypto";
import {resolve,join} from "node:path";
import {catalogMap} from "@b5/card-catalog";
import {Engine,createComputerPlayer,BUILTIN_COMPUTER_PLAYERS,checkInvariants} from "@b5/engine-kernel";
import {CardMatchProfiler} from "./card-match-profile";
import {recordGame} from "./game-recording";

/** Offline/private diagnostics. Evaluations always profile and retain their own replay. */
interface Config {recording:string;policy:string;seed:number;maxTurns:number;maxDecisions:number;timeoutSeconds:number;captureSnapshots?:boolean}
const [configPath,outputPath]=process.argv.slice(2),config:Config=JSON.parse(readFileSync(resolve(configPath),"utf8")),output=resolve(outputPath);
if(!config.recording || !BUILTIN_COMPUTER_PLAYERS.some(p=>p.id===config.policy) || ![config.seed,config.maxTurns,config.maxDecisions,config.timeoutSeconds].every(n=>Number.isInteger(n)&&n>0))throw new Error("Supply recording, installed policy, positive seed and finite positive evaluation limits.");
mkdirSync(output,{recursive:true});
if(existsSync(join(output,"result.json"))||existsSync(join(output,"decisions.jsonl")))throw new Error("Use a fresh results directory.");
const input=readFileSync(resolve(config.recording)),archive=JSON.parse(input.toString("utf8").replace(/^\uFEFF/,""));
if(archive.format!=="b5-game-recording"||archive.version!==2||!archive.frames[0]?.state?.factions)throw new Error("Expected a version 2 compact game recording.");
writeFileSync(join(output,"configuration.json"),JSON.stringify({...config,recordingSha256:createHash("sha256").update(input).digest("hex")},null,2));
writeFileSync(join(output,"opening-recording.json"),input);
process.env.REPLAY_DB_PATH=join(output,"replays.sqlite");
const profile=new CardMatchProfiler();await profile.start();
const result:any={schema:"b5.turn-planner-evaluation.v1",config,startedAt:new Date().toISOString(),status:"running",accepted:0,rejected:0,timeouts:0,diagnostics:[],memory:[],standings:[],seats:{},source:process.cwd()};
const began=performance.now(),catalog=catalogMap(),definition=BUILTIN_COMPUTER_PLAYERS.find(p=>p.id===config.policy)!;
let engine:Engine|undefined;
const save=()=>{profile.sampleMemory();result.memory.push({elapsedMs:performance.now()-began,accepted:result.accepted,...process.memoryUsage()});writeFileSync(join(output,"checkpoint.json"),JSON.stringify({...result,profile:profile.checkpoint()},null,2));};
// Private offline evidence only; never deliver these authoritative snapshots to a controller.
const saveState=(name:string)=>{if(!config.captureSnapshots||!engine)return;const start=performance.now();writeFileSync(join(output,name),JSON.stringify(engine.snapshot()));profile.record("snapshot-checkpoint",start);};
try{
  const setup=performance.now(),factions=Object.values(archive.frames[0].state.factions).map((f:any)=>({seatId:f.seatId,factionId:f.factionId,race:f.race,displayName:f.displayName,designations:f.designations??[]}));
  engine=new Engine(`planner-${config.policy}-${config.seed}`,archive.summary.manifest,factions as any,config.seed,{catalog});
  recordGame(engine,{source:"evaluation",seed:config.seed,seats:factions.map((f:any)=>({seatId:f.seatId,controller:"computer",computerPlayerId:config.policy,computerPlayerHash:createHash("sha256").update(JSON.stringify(definition)).digest("hex")}))});
  // Reuse the submitted decks and opening choices, never later human decisions.
  for(const frame of archive.frames.slice(1)){
    if(engine.state.status==="playing")break;
    const a=engine.apply(frame.actor,{...frame.command,matchId:engine.state.matchId,expectedVersion:engine.state.version});
    if(!a.ok)throw new Error(`Opening setup rejected: ${a.error?.message}`);
  }
  profile.record("setup",setup);
  const agents=new Map(factions.map((f:any)=>[f.seatId,createComputerPlayer(definition,catalog.values())]));
  let turn=-1;
  while(engine.state.status!=="finished"&&engine.state.pending&&result.accepted<config.maxDecisions&&engine.state.turn<=config.maxTurns){
    if(performance.now()-began>config.timeoutSeconds*1000){result.status="wall-time-limit";break;}
    if(turn!==engine.state.turn){turn=engine.state.turn;result.standings.push({turn,phase:engine.state.phase,seats:engine.projectReplay().factions});if(turn%10===0)saveState(`state-turn-${turn}.private.json`);}
    const seat=engine.state.pending.chooserSeat,agent=agents.get(seat)!,projection=performance.now();
    const {observation,planningState:packet}=engine.observeWithPlanningState(seat),observationElapsedMs=performance.now()-projection;profile.record("observation-and-packet",projection);
    const input={observation,planningState:packet,decision:observation.pending?.decision??null,rememberedEvents:observation.log,budget:{maxSteps:192,deadlineMs:1000}};
    const start=performance.now();let timer:ReturnType<typeof setTimeout>|undefined;
    const answer=await Promise.race([agent.decide(structuredClone(input)),new Promise<never>((_,reject)=>{timer=setTimeout(()=>{result.timeouts++;reject(new Error(`Controller deadline exceeded: ${seat}`));},1000);})]).finally(()=>clearTimeout(timer));
    const elapsedMs=performance.now()-start;profile.record("decide",start);
    if(elapsedMs>1000){result.timeouts++;throw new Error(`Controller exceeded deadline: ${seat}`);}
    const inspection="inspectPlan" in agent?(agent as any).inspectPlan():undefined;
    const ids=answer.command.args.optionIds as string[]|undefined,action=answer.command.kind==="freeCharacterEntry"?"freeCharacterEntry":ids?.[0]?.split(":")[0]??answer.command.kind;
    const metrics=result.seats[seat]??={choices:{},declarations:0,passes:0,postTenDeclarations:0,fallbacks:0};
    metrics.choices[action]=(metrics.choices[action]??0)+1;
    if(action==="declare"){metrics.declarations++;if(observation.factions.find(f=>f.seatId===seat)!.influenceRating>=10)metrics.postTenDeclarations++;}
    if(action==="pass")metrics.passes++;
    if(inspection?.lastDecision?.path==="unverified-declaration")metrics.fallbacks++;
    const row={ordinal:result.accepted,turn,seat,version:observation.version,kind:input.decision?.kind,selected:ids,commandKind:answer.command.kind,elapsedMs,own:observation.factions.find(f=>f.seatId===seat),unknown:packet.unknown,
      inspection:inspection&&{diagnostics:inspection.diagnostics,lastDecision:inspection.lastDecision,failures:inspection.failures,plan:inspection.plan&&{declaration:inspection.plan.declaration,complete:inspection.plan.complete,certifiedPrefix:inspection.plan.certifiedPrefix,score:inspection.plan.score,expansions:inspection.plan.expansions}}};
    const applyContext={ordinal:row.ordinal,turn,phase:engine.state.phase,substep:engine.state.substep,seat,kind:input.decision?.kind??answer.command.kind,flow:String(engine.state.pending?.resume.flow??""),optionIds:ids??[]};
    const applyStarted=performance.now(),accepted=engine.apply(seat,{...answer.command,matchId:engine.state.matchId,commandId:`evaluation-${result.accepted}`}),applyElapsedMs=performance.now()-applyStarted;profile.recordCommand(applyStarted,applyContext);
    const cycleMs=performance.now()-projection;
    appendFileSync(join(output,"decisions.jsonl"),JSON.stringify({...row,observationElapsedMs,applyElapsedMs,cycleMs,accepted:accepted.ok})+"\n");
    appendFileSync(join(output,"timings.jsonl"),JSON.stringify({ordinal:row.ordinal,turn,seat,kind:row.kind,elapsedMs,observationElapsedMs,applyElapsedMs,cycleMs})+"\n");
    if(!accepted.ok){result.rejected++;throw new Error(`Rejected decision: ${accepted.error?.message}`);}
    result.accepted++;
    if(result.accepted%25===0){save();console.log(JSON.stringify({accepted:result.accepted,turn,declarations:Object.values(result.seats).map((s:any)=>s.declarations)}));}
  }
  if(result.status==="running")result.status=engine.state.status==="finished"?"finished":engine.state.turn>config.maxTurns?"turn-limit":result.accepted>=config.maxDecisions?"decision-limit":"no-pending-decision";
  result.final={turn:engine.state.turn,phase:engine.state.phase,winners:engine.state.winners,seats:engine.projectReplay().factions,invariants:checkInvariants(engine.state)};
  if(result.final.invariants.length)throw new Error(`Final invariant failure: ${result.final.invariants[0]}`);
}catch(error){result.status=result.timeouts?"controller-timeout":"failed";result.error=String(error);}
finally{try{saveState("final-state.private.json");}catch(error){result.diagnostics.push(`Private snapshot unavailable: ${String(error)}`);}save();result.profile=await profile.finish(join(output,"cpu.cpuprofile"));result.elapsedMs=performance.now()-began;writeFileSync(join(output,"result.json"),JSON.stringify(result,null,2));console.log(JSON.stringify({status:result.status,error:result.error,accepted:result.accepted,turn:result.final?.turn,seats:result.seats,profile:result.profile.status}));}
if(["failed","controller-timeout"].includes(result.status))process.exitCode=1;
