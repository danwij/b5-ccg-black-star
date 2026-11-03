import {it,expect} from "vitest";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {trainingSeedsForGeneration,sampleProfile,validateTuning,scoreEvaluation,updateDistribution,runTuning,type TuneConfig} from "./tune-computer-weights";
const config=()=>({...JSON.parse(readFileSync(new URL("../weight-tuning.overnight.json",import.meta.url),"utf8")),cooldownMs:0,evaluationCooldownMs:0}) as TuneConfig;
it("validates independent holdouts and bounded positive search weights",()=>{
 for(const style of ["offensive","defensive"])expect(()=>validateTuning(JSON.parse(readFileSync(new URL(`../weight-tuning.${style}.json`,import.meta.url),"utf8")))).not.toThrow();
 expect(()=>validateTuning({...config(),playersPerGame:3} as unknown as TuneConfig)).toThrow("two-player");
 for(const workers of [0,9,1.5])expect(()=>validateTuning({...config(),workers})).toThrow("Worker count");
 expect(()=>validateTuning({...config(),workers:8})).not.toThrow();
 const c=config();expect(()=>validateTuning(c)).not.toThrow();c.heldOutSeeds=[c.trainSeeds[0]];expect(()=>validateTuning(c)).toThrow("disjoint");
 const aliased=config();aliased.heldOutSeeds=[aliased.trainSeeds[0]+4294967296];expect(()=>validateTuning(aliased)).toThrow("32-bit");
 const d=config();d.dimensions[0].min=0;expect(()=>validateTuning(d)).toThrow("dimensions");
});
it("samples reproducibly and updates smoothed elite log weights",()=>{
 const c=config(),state={rng:73,mean:c.dimensions.map(()=>0),sigma:c.dimensions.map(()=>0.25)},other=structuredClone(state);
 const a=sampleProfile(c,state,"test"),b=sampleProfile(c,other,"test");expect(a).toEqual(b);expect(state.rng).toBe(other.rng);
 for(const d of c.dimensions)expect(a[d.group][d.key]).toBeGreaterThanOrEqual(d.min);
 const elite=structuredClone(a);for(const d of c.dimensions)elite[d.group][d.key]=1.4;
 updateDistribution(c,state,[elite]);expect(state.mean.every(m=>m>0)).toBe(true);expect(state.sigma.every(s=>s>=c.minimumSigma)).toBe(true);
});
it("excludes failures and unfinished pairs rather than manufacturing wins",()=>{
 const game={seed:1,deck:"x",reverseSeats:false,subjectSeat:"human",finished:true};
 const result={games:[{...game,variant:"baseline",outcome:"loss"},{...game,variant:"candidate",outcome:"win"}]} as any;
 expect(scoreEvaluation(result,1)).toMatchObject({eligible:true,score:1,pairs:1});
 result.games[1].finished=false;result.games[1].outcome="incomplete";expect(scoreEvaluation(result,1).eligible).toBe(false);
 result.games[1].failure="illegal";expect(scoreEvaluation(result,1).score).toBeNull();
});
it("checkpoints before work, resumes exactly, and refuses changed experiments",async()=>{
 const dir=mkdtempSync(join(process.cwd(),".b5-tuning-test-"));
 try{
  const c=config();c.hours=1e-12;
  const first=await runTuning(c,dir),second=await runTuning(c,dir);expect(second).toEqual(first);
  c.seed++;await expect(runTuning(c,dir)).rejects.toThrow("changed");
 }finally{rmSync(dir,{recursive:true,force:true});}
},30000);

it("runs real isolated workers and rejects an unfinished generation without testing holdouts",async()=>{
 const dir=mkdtempSync(join(process.cwd(),".b5-tuning-test-"));
 try{
  const c=config();Object.assign(c,{hours:0.1,evaluationMinutes:2,generations:1,population:2,seedsPerGeneration:1,trainSeeds:[227],heldOutSeeds:[1009],decks:["minbari-fleets"],limit:2});
  await expect(runTuning(c,dir)).rejects.toThrow("No eligible candidates");
  const checkpoint=JSON.parse(readFileSync(join(dir,"checkpoint.json"),"utf8"));
  expect(checkpoint.population).toHaveLength(2);expect(checkpoint.population.every((p:any)=>p.score===null&&!p.eligible)).toBe(true);
  expect(checkpoint.phase).toBe("train");expect(checkpoint.heldOutReport).toBeUndefined();
  expect(JSON.parse(readFileSync(join(dir,"g0-c0.json"),"utf8")).cases).toEqual([]);
  expect(JSON.parse(readFileSync(join(dir,"g0-c1.json"),"utf8")).execution).toMatchObject({simulatedGames:4,reusedGames:4});
 }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

it("rotates common seed batches across the full pool without touching heldouts",()=>{
 const c=config(),seen=[];
 for(let generation=0;generation<c.generations;generation++){
  const batch=trainingSeedsForGeneration(c,generation);
  expect(batch).toEqual(trainingSeedsForGeneration(structuredClone(c),generation));
  expect(batch).toHaveLength(4);expect(batch.some(s=>c.heldOutSeeds.includes(s))).toBe(false);seen.push(...batch);
 }
 expect(seen).toEqual(c.trainSeeds);expect(new Set(seen).size).toBe(16);
 c.generations=1;expect(()=>validateTuning(c)).toThrow("entire training pool");
});

it("enforces an absolute deadline on an isolated worker without scoring partial results",async()=>{
 const dir=mkdtempSync(join(process.cwd(),".b5-tuning-test-"));
 try{
  const c=config();Object.assign(c,{hours:0.1,evaluationMinutes:2,stopAt:new Date(Date.now()+1500).toISOString(),cooldownMs:10000});
  const state=await runTuning(c,dir);
  expect(state.phase).toBe("train");expect(state.population[0].score).toBeUndefined();
  expect(JSON.parse(readFileSync(join(dir,"g0-c0.failure.json"),"utf8")).status).toBe("timeout");
 }finally{rmSync(dir,{recursive:true,force:true});}
},30000);

it("prefills baseline games before overlapping candidate workers and checkpoints every result",async()=>{
 const dir=mkdtempSync(join(process.cwd(),".b5-tuning-test-"));
 try{
  const c=config();Object.assign(c,{hours:.1,evaluationMinutes:2,generations:1,population:3,workers:2,seedsPerGeneration:1,trainSeeds:[227],heldOutSeeds:[1009],decks:["minbari-fleets"],limit:2,cooldownMs:200});
  await expect(runTuning(c,dir)).rejects.toThrow("No eligible candidates");
  const reports=[0,1,2].map(i=>JSON.parse(readFileSync(join(dir,`g0-c${i}.json`),"utf8")));
  expect(reports[0].execution).toMatchObject({simulatedGames:6,reusedGames:2});
  for(const r of reports.slice(1)){
   expect(r.execution).toMatchObject({simulatedGames:4,reusedGames:4});
   expect(r.worker.startedAt).toBeGreaterThanOrEqual(reports[0].worker.completedAt);
   expect(r.games.filter((g:any)=>g.variant==="baseline").map((g:any)=>g.commandTraceHash)).toEqual(reports[0].games.filter((g:any)=>g.variant==="baseline").map((g:any)=>g.commandTraceHash));
  }
  expect(reports[1].worker.startedAt).toBeLessThan(reports[2].worker.completedAt);
  expect(reports[2].worker.startedAt).toBeLessThan(reports[1].worker.completedAt);
  expect(JSON.parse(readFileSync(join(dir,"checkpoint.json"),"utf8")).population.every((p:any)=>p.score===null&&!p.eligible)).toBe(true);
  const progress=JSON.parse(readFileSync(join(dir,"progress.json"),"utf8"));
  expect([0,1,2].map(i=>join(dir,`g0-c${i}.json`))).toContain(progress.evaluation);
  expect(progress).toEqual(JSON.parse(readFileSync(progress.evaluation+".progress.json","utf8")));
  for(const i of [0,1,2])expect(JSON.parse(readFileSync(join(dir,`g0-c${i}.json.progress.json`),"utf8")).evaluation).toBe(join(dir,`g0-c${i}.json`));
 }finally{rmSync(dir,{recursive:true,force:true});}
},60000);
