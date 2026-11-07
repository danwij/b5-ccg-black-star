import {describe,it,expect} from "vitest";
import {catalogMap} from "@b5/card-catalog";
import {HeuristicAgent,runSeatAgents} from "@b5/engine-kernel";
import {createComputerSmokeMatch} from "./computer-player-smoke";

describe("Drakh computer development through native commands",()=>{
 it.each([227,229,233,239].flatMap(seed=>[false,true].map(reverseSeats=>({seed,reverseSeats}))))("converts and develops seed $seed reversed=$reverseSeats",async({seed,reverseSeats})=>{
  const engine=createComputerSmokeMatch(seed,{opponentDeckId:"drakh-pawns",reverseSeats});
  const apply=engine.apply.bind(engine),accepted:string[]=[];
  engine.apply=(seat,command)=>{const result=apply(seat,command);expect(result.ok,result.error?.message).toBe(true);if(seat==="narn")accepted.push(...((command.args.optionIds??[]) as string[]));return result;};
  const agent=()=>new HeuristicAgent(catalogMap().values());
  const report=await runSeatAgents(engine,{human:agent(),narn:agent()},{maxSteps:1,deadlineMs:1000},160);
  const seat=engine.state.factions.find(f=>f.seatId==="narn")!;
  expect(["decision-limit","finished"]).toContain(report.reason);
  if(report.reason==="finished")expect(engine.state.winners).toContainEqual({seatId:"narn",method:"major-secret-masters"});
  expect(seat.drakh).toBe(true);
  expect(seat.race).toBe("Centauri");
  expect(seat.designations).toContain("drakh");
  expect(["owner:286","owner:1252","owner:1348","owner:1355","owner:1607"]).toContain(engine.state.instances[seat.ambassadorInstanceId!].definitionId);
  expect(accepted.some(id=>id.startsWith("drakh:"))).toBe(true);
  expect(accepted).toContain("search");
 },60000);
});
