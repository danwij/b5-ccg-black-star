import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {resistanceSetup,HUMAN,must,conflictFor,statPeer,injectCard} from "../../../packages/rules-fixtures/src/dynamic-resistance-fixtures";
describe("Dynamic resistance through MatchSession",()=>{
 it("Dangerous Game selects a specific public conflict and keeps other policy targets separate",async()=>{
  const s=resistanceSetup("owner:310"),original=s.conflict.id,peer=statPeer(s,"Human","character",20,HUMAN),next=conflictFor(s.engine,peer.id,"intrigue");s.engine.state.conflicts.push(s.conflict);next.initiatorSeat=s.other.seatId;
  const source=injectCard(s.engine,HUMAN,s.definition,"hand");s.engine.state.cursor=s.engine.state.initiative.indexOf(HUMAN);s.engine["promptAction"](false);
  const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);
  session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic choice");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};
  await session.chooseLegalAction(`play:${source.id}`);expect(s.engine.state.pending?.resume.flow).toBe("target");await session.chooseLegalAction(next.id);
  expect(s.engine.state.conflictPolicies?.filter(p=>p.conflictId===original).length).toBe(1);expect(s.engine.state.conflictPolicies?.filter(p=>p.conflictId===next.id).length).toBe(1);expect(s.seat.appliedInfluence).toBe(8);
 });
});
