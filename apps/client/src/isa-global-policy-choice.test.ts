import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {isaPolicySetup,HUMAN,NARN,must,injectCard} from "../../../packages/rules-fixtures/src/isa-policy-card-fixtures";
describe("The Rangers mandatory recipient through MatchSession",()=>{
 it("offers both current members to the prior controller and submits the selected seat",async()=>{
  const s=isaPolicySetup("owner:1505","support"),third="third";s.engine.state.factions.push({...structuredClone(s.other),seatId:third});s.engine.state.isa.members=[HUMAN,third];const fleet=injectCard(s.engine,NARN,s.catalog.get("owner:708")!,"support");expect(s.engine["promptRangersTransfer"]()).toBe(true);
  const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId}as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(NARN);session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(NARN,message.command));session.observation=s.engine.project(NARN);};
  expect(session.observation!.legalActions.map(a=>a.id)).toEqual(expect.arrayContaining([HUMAN,third]));expect(s.engine.project(HUMAN).legalActions.map(a=>a.id)).not.toContain(third);await session.chooseLegalAction(third);expect(s.engine.state.instances[fleet.id].controllerSeat).toBe(third);expect(s.engine.state.instances[fleet.id].ownerSeat).toBe(NARN);expect(s.engine.state.isaFleetTransfer).toBeUndefined();
 });
});
