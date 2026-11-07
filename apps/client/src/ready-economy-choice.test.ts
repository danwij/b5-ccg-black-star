import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {readyEconomySetup,nextEconomyReady} from "../../../packages/rules-fixtures/src/ready-economy-fixtures";
import {HUMAN,NARN,must} from "../../../packages/rules-fixtures/src/helpers";
import {chooseAction} from "../../../packages/rules-fixtures/src/passive-wave-fixtures";
describe("Delayed council economy through the table session",()=>{
 for(const own of [false,true])it(`Trade Sanctions: select ${own?"own":"opponent"} faction, order ballots and expose its obligation`,async()=>{
  const s=readyEconomySetup("owner:1554");must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));
  const sessions=new Map([HUMAN,NARN].map(seat=>[seat,new MatchSession()]));
  const refresh=()=>{for(const [seat,session] of sessions)session.observation=s.engine.project(seat);};
  for(const [seat,session] of sessions){session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic choice");must(s.engine.apply(seat,message.command));refresh();};}refresh();
  await sessions.get(HUMAN)!.chooseLegalAction((own?s.seat:s.other).ambassadorInstanceId!);
  await sessions.get(HUMAN)!.chooseLegalAction(NARN);
  await sessions.get(NARN)!.chooseLegalAction("yes");
  await sessions.get(HUMAN)!.chooseLegalAction("yes");
  const target=own?HUMAN:NARN;
  expect(sessions.get(HUMAN)!.observation!.factions.find(f=>f.seatId===target)?.readyPayments).toEqual([{turn:s.engine.state.turn+1,timing:"endReady",amount:4}]);
  nextEconomyReady(s);expect(s.engine.state.factions.find(f=>f.seatId===target)!.appliedInfluence).toBe(4);
 });
});
