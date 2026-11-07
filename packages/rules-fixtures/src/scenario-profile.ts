import {afterAll,afterEach,beforeAll,beforeEach,expect} from "vitest";
import {Session} from "node:inspector";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {dirname} from "node:path";

/** Optional worker-side profiling: the CPU profile contains the actual scenario work. */
export function profileScenarioSuite(output:string|undefined){
  if(!output)return;
  const session=new Session(),post=(method:string,params:object={})=>new Promise<Record<string,unknown>>((resolve,reject)=>session.post(method,params,(error,result)=>error?reject(error):resolve(result as Record<string,unknown>)));
  const phases:Array<{name:string;durationMs:number;memory:NodeJS.MemoryUsage}>=[],memory:Array<{elapsedMs:number;usage:NodeJS.MemoryUsage}>=[];
  let timer:ReturnType<typeof setInterval>,started=0,testStarted=0;
  beforeAll(async()=>{mkdirSync(dirname(output),{recursive:true});session.connect();await post("Profiler.enable");await post("Profiler.setSamplingInterval",{interval:10000});await post("Profiler.start");started=performance.now();timer=setInterval(()=>memory.push({elapsedMs:performance.now()-started,usage:process.memoryUsage()}),100);});
  beforeEach(()=>{testStarted=performance.now();});
  afterEach(()=>{const usage=process.memoryUsage();phases.push({name:expect.getState().currentTestName??"scenario",durationMs:performance.now()-testStarted,memory:usage});memory.push({elapsedMs:performance.now()-started,usage});});
  afterAll(async()=>{clearInterval(timer);const result=await post("Profiler.stop");session.disconnect();writeFileSync(output+".cpuprofile",JSON.stringify(result.profile));writeFileSync(output+".json",JSON.stringify({status:"complete",kind:"deterministic native card-scoring scenarios; not a playing-strength comparison",samplingIntervalUs:10000,configuration:{workers:1,fixtureSeed:7,decisionBudget:{maxSteps:1,deadlineMs:1000},agentVersion:"0.65.0"},durationMs:performance.now()-started,phases,memory,finalMemory:process.memoryUsage(),resourceUsage:process.resourceUsage(),frozenSource:process.env.B5_SCORING_PROVENANCE?JSON.parse(readFileSync(process.env.B5_SCORING_PROVENANCE,"utf8")):undefined},null,2)+"\n");});
}
