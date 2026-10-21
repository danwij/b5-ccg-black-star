import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {outsideAttackSetup,outsideOption,HUMAN,NARN,must} from "../../../packages/rules-fixtures/src/outside-attack-fixtures";
describe("Special fleet attack through the table session",()=>{
 for(const id of ["owner:473","owner:732"])it(`${id}: server-generated legal action resolves through the normal client choice`,async()=>{
  const s=outsideAttackSetup(id);s.engine.state.cursor=s.engine.state.initiative.indexOf(s.actor);s.engine.state.passMarks=[];s.engine["promptAction"](false);
  const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(s.actor);
  session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic choice");must(s.engine.apply(s.actor,message.command));session.observation=s.engine.project(s.actor);};
  expect(session.observation.legalActions.some(action=>action.id===outsideOption(s))).toBe(true);
  await session.chooseLegalAction(outsideOption(s));expect(s.attacker.rotated).toBe(true);expect(s.engine.state.conflicts).toEqual([]);
  expect(s.engine.project(HUMAN).pending?.decision?.options.some(option=>option.id.includes(":outside"))??false).toBe(false);
 });
});
