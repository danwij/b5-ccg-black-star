import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {controlSetup,HUMAN,must} from "../../../packages/rules-fixtures/src/participation-control-fixtures";
describe("Obey public conflict choice",()=>{
 it("keeps payer and influence unspent until one of the target's conflicts is chosen",async()=>{
  const s=controlSetup("owner:1029");s.engine.state.conflicts.push({...structuredClone(s.conflict),id:"second-obey"});s.engine.state.cursor=s.engine.state.initiative.indexOf(HUMAN);s.engine["promptAction"](false);
  const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);
  session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected command");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};
  await session.chooseLegalAction(`play:${s.subject.id}`);expect(s.engine.state.pending!.resume.flow).toBe("event-target-conflict");expect(s.host.rotated).toBe(false);expect(s.seat.appliedInfluence).toBe(0);
  await session.chooseLegalAction("second-obey");expect(s.host.rotated).toBe(true);expect(s.seat.appliedInfluence).toBe(4);expect(s.engine.state.participationEffects).toEqual([expect.objectContaining({targetId:s.host.id,conflictId:"second-obey",kind:"block-entry"})]);
 });
});
