import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {paidSetup,HUMAN,must} from "../../../packages/rules-fixtures/src/paid-activation-fixtures";
describe("Crystal Cities public payment and side choice",()=>{
 it("submits the selected payment and side without spending or rotating early",async()=>{
  const s=paidSetup();s.engine.state.cursor=s.engine.state.initiative.indexOf(HUMAN);s.engine["promptAction"](false);
  const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);
  session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected command");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};
  await session.chooseLegalAction(`activate:${s.subject.id}`);
  if(s.engine.state.pending!.resume.flow==="activate-target")await session.chooseLegalAction(s.conflict.id);
  expect(s.engine.state.pending!.resume.flow).toBe("activated-conflict-strength");expect(s.subject.rotated).toBe(false);expect(s.host.rotated).toBe(false);expect(s.seat.appliedInfluence).toBe(0);
  await session.chooseLegalAction("oppose:8");expect(s.subject.rotated).toBe(true);expect(s.host.rotated).toBe(false);expect(s.seat.appliedInfluence).toBe(8);expect(s.conflict.strengthAdjustments).toEqual([expect.objectContaining({role:"oppose",amount:2})]);
 });
});
