import {it,expect} from "vitest";
import {mkdtempSync,readFileSync,readdirSync,rmSync} from "node:fs";
import {join} from "node:path";
import {benchmarkWorkers,type Config} from "./benchmark-computer-workers";

const config:Config={jobs:[227,229,233,239,241].map((seed,i)=>({seed,deck:i%2?"drakh-pawns":"minbari-fleets",reverseSeats:!!(i%2)})),limit:8,budget:{maxSteps:1,deadlineMs:1000},cooldownMs:0,order:[2],timeoutSeconds:60,heapMB:1536};
it("queues each game exactly once and preserves fixed-batch command/state hashes",async()=>{
 const dir=mkdtempSync(join(process.cwd(),".b5-experiments-queue-test-"));
 try{
  const fixed=await benchmarkWorkers(config,join(dir,"fixed"));
  const queued=await benchmarkWorkers({...config,scheduler:"dynamic"},join(dir,"queued"));
  expect(queued[0]).toMatchObject({scheduler:"dynamic",workerCount:2,failures:0,decisions:40});
  expect(queued[0].signatures).toEqual(fixed[0].signatures);
  const reports=readdirSync(join(dir,"queued")).filter(name=>/^r0-w\d+\.json$/.test(name)).map(name=>JSON.parse(readFileSync(join(dir,"queued",name),"utf8")));
  const seeds=reports.flatMap(report=>report.games.map((game:any)=>game.job.seed));
  expect(seeds.sort()).toEqual(config.jobs.map(job=>job.seed).sort());
  expect(reports.every(report=>report.games.length>0)).toBe(true);
  // More requested workers than jobs does not launch empty workers or hang IPC.
  const small=await benchmarkWorkers({...config,jobs:config.jobs.slice(0,1),order:[8],scheduler:"dynamic"},join(dir,"small"));
  expect(small[0]).toMatchObject({workerCount:1,decisions:8,failures:0});
 }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

it("rejects invalid scheduling and terminates an overdue worker",async()=>{
 const dir=mkdtempSync(join(process.cwd(),".b5-experiments-queue-test-"));
 try{
  await expect(benchmarkWorkers({...config,scheduler:"unknown" as any},dir)).rejects.toThrow("scheduler");
  await expect(benchmarkWorkers({...config,scheduler:"dynamic",timeoutSeconds:0.001},dir)).rejects.toThrow("timeout");
 }finally{rmSync(dir,{recursive:true,force:true});}
},10000);
