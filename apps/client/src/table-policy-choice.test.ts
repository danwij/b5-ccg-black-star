import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {tablePolicySetup,HUMAN,NARN,must,injectCard} from "../../../packages/rules-fixtures/src/table-policy-fixtures";
describe("Persistent table policies through the session",()=>{
 it("Obstacles to Victory selects the opponent agenda from actual legal hosts",async()=>{
  const s=tablePolicySetup("owner:1032"),own=injectCard(s.engine,HUMAN,s.catalog.get(s.agenda.definitionId)!,"agenda");
  s.engine.state.cursor=s.engine.state.initiative.indexOf(HUMAN);s.engine.state.passMarks=[];s.engine["promptAction"](false);
  const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);
  session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected a semantic choice");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};
  await session.chooseLegalAction(`sponsor:${s.subject.id}`);
  if(s.engine.state.pending?.resume.flow==="sponsor-pick")await session.chooseLegalAction(s.sponsor.id);
  expect(s.engine.state.pending?.resume.flow).toBe("attach-enhancement");
  expect(s.engine.state.pending!.options.map(o=>o.id).sort()).toEqual([own.id,s.agenda.id].sort());
  expect(s.engine.state.pending!.options.some(o=>o.id===s.peer.id)).toBe(false);
  await session.chooseLegalAction(s.agenda.id);expect(s.subject.attachedTo).toBe(s.agenda.id);expect(s.agenda.controllerSeat).toBe(NARN);
 });
});
