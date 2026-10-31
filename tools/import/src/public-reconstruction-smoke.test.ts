import {it,expect} from "vitest";
import {HeuristicAgent,runSeatAgents,reconstructPublicState} from "@b5/engine-kernel";
import {catalogMap} from "@b5/card-catalog";
import {createComputerSmokeMatch} from "./computer-player-smoke";

it.each(["minbari-fleets","centauri-home-intrigue","non-aligned-coalition"])("reconstructs public state through a bounded %s match",async opponentDeckId=>{
 const engine=createComputerSmokeMatch(223,{opponentDeckId}),catalog=catalogMap();
 const apply=engine.apply.bind(engine);let captures=0;
 engine.apply=(seat,command)=>{
  const packet=engine.exportPublicReconstruction(seat);
  const restored=reconstructPublicState(JSON.parse(JSON.stringify(packet)),packet.binding,catalog.values());
  expect(restored.engine.project(seat).factions).toEqual(engine.project(seat).factions);
  expect("apply" in restored.engine).toBe(false);
  captures++;
  return apply(seat,command);
 };
 const result=await runSeatAgents(engine,{human:new HeuristicAgent(catalog.values()),narn:new HeuristicAgent(catalog.values())},{maxSteps:8,deadlineMs:10000},50);
 expect(captures).toBe(result.decisions);expect(captures).toBeGreaterThan(0);
},60000);
