import {it,expect} from "vitest";
import {computerStyle} from "@b5/engine-kernel";
import {compareProfiles,compareDecisionCases,outcomeForSeat} from "./compare-computer-profiles";
it("pairs settings across decks and orders, retains incomplete outcomes and replays authorized cases",async()=>{
 const profile=computerStyle("balanced");
 const result=await compareProfiles({schema:"b5.profile-experiment.v1",candidate:profile,baseline:profile,seeds:[227],decks:["minbari-fleets"],limit:2,policy:"heuristic",budget:{maxSteps:8,deadlineMs:10000},split:"tuning"});
 expect(result.games).toHaveLength(8);
 expect(result.games.every(g=>g.cardExposure.human.length>0&&g.cardExposure.narn.length>0)).toBe(true);expect(result.games.every(g=>!g.failure)).toBe(true);
 expect(result.summary.baseline.incomplete).toBe(4);expect(result.summary.candidate.incomplete).toBe(4);
 expect(result.cases.length).toBeGreaterThan(0);
 const replay=await compareDecisionCases(result.cases,profile,profile);
 expect(replay.every(row=>!row.changed)).toBe(true);
 expect(JSON.stringify(result.cases)).not.toContain('"randomState"');
},60000);

import {mkdtempSync,rmSync,readFileSync,writeFileSync,readdirSync} from "node:fs";
import {join} from "node:path";
import {ComputerGameCache} from "./computer-game-cache";
it("resumes game checkpoints, reuses baselines, and invalidates changed settings",async()=>{
 const dir=mkdtempSync(join(process.cwd(),".b5-cache-test-"));
 try{
  const profile=computerStyle("balanced"),config={schema:"b5.profile-experiment.v1" as const,candidate:profile,baseline:profile,seeds:[227],decks:["minbari-fleets"],limit:2,policy:"heuristic" as const,budget:{maxSteps:8,deadlineMs:10000},split:"tuning" as const,recordCases:false};
  const cache=new ComputerGameCache(dir,"frozen-code",128*1024*1024,0);
  await expect(compareProfiles(config,progress=>{if(progress.completed===3)throw new Error("interrupt");},cache)).rejects.toThrow("interrupt");
  const resumed=await compareProfiles(config,undefined,cache);
  expect(resumed.execution).toMatchObject({simulatedGames:4,reusedGames:4});
  expect(resumed.games.filter(g=>g.variant==="baseline").map(g=>g.simulationId)).toEqual([resumed.games[0].simulationId,resumed.games[0].simulationId,resumed.games[4].simulationId,resumed.games[4].simulationId]);
  expect(resumed.games).toHaveLength(8);expect(new Set(resumed.games.map(g=>g.key)).size).toBe(8);
  const fresh=await compareProfiles(config);
  expect(resumed.summary).toEqual(fresh.summary);
  expect(resumed.games.map(g=>g.commandTraceHash)).toEqual(fresh.games.map(g=>g.commandTraceHash));
  const repeat=await compareProfiles(config,undefined,cache);
  expect(repeat.execution.simulatedGames).toBe(0);expect(repeat.games).toEqual(resumed.games);
  const changed=structuredClone(config);changed.candidate=computerStyle("offensive");
  expect((await compareProfiles(changed,undefined,cache)).execution).toMatchObject({simulatedGames:4,reusedGames:4});
  expect((await compareProfiles({...config,split:"held-out"},undefined,cache)).execution.reusedGames).toBe(2);
  expect((await compareProfiles({...config,limit:1},undefined,cache)).execution.reusedGames).toBe(2);
  expect((await compareProfiles(config,undefined,new ComputerGameCache(dir,"new-code",128*1024*1024,0))).execution.reusedGames).toBe(2);
  expect(()=>new ComputerGameCache(dir,"x",1,0).write("key",{})).toThrow("disk limit");
 }finally{rmSync(dir,{recursive:true,force:true});}
},60000);
it("rejects corrupt cached outcomes",()=>{
 const dir=mkdtempSync(join(process.cwd(),".b5-cache-test-"));
 try{
  const cache=new ComputerGameCache(dir,"code",128*1024*1024,0);cache.write("key",{outcome:"loss"});
  const path=join(dir,"games",readdirSync(join(dir,"games"))[0]);const row=JSON.parse(readFileSync(path,"utf8"));row.game.outcome="win";writeFileSync(path,JSON.stringify(row));
  expect(()=>cache.read("key")).toThrow("Invalid cached game");
 }finally{rmSync(dir,{recursive:true,force:true});}
});

it("derives both baseline seat outcomes without rerunning or reversing winners",()=>{
 const game={finished:true,winners:[{seatId:"human"}]};
 expect(outcomeForSeat(game,"human")).toBe("win");expect(outcomeForSeat(game,"narn")).toBe("loss");
 expect(outcomeForSeat({...game,winners:[{seatId:"human"},{seatId:"narn"}]},"narn")).toBe("shared-win");
 expect(outcomeForSeat({...game,winners:[]},"human")).toBe("draw");
 expect(outcomeForSeat({...game,finished:false},"human")).toBe("incomplete");
 expect(outcomeForSeat({...game,failure:"deadline"},"human")).toBe("failure");
});
