import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {abilityStateSetup,abilityValue,HUMAN,must} from "../../../packages/rules-fixtures/src/ability-state-fixtures";
describe("Ability state choices through the table session",()=>{
 for(const id of ["owner:363","owner:293"])it(`${id}: choose the card, sponsor when required and select the actual target`,async()=>{
  const s=abilityStateSetup(id);s.engine.state.cursor=s.engine.state.initiative.indexOf(HUMAN);s.engine.state.passMarks=[];s.engine["promptAction"](false);
  const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic choice");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};
  await session.chooseLegalAction(`${id==="owner:363"?"play":"sponsor"}:${s.subject.id}`);
  for(let n=0;n<6;n++){const p=s.engine.state.pending;if(!p || p.resume.flow==="action")break;await session.chooseLegalAction(p.resume.flow==="sponsor-pick"?s.sponsor.id:s.host.id);}
  expect(abilityValue(s,id==="owner:363"?"diplomacy":"intrigue")).toBe(id==="owner:363"?1:15);
 });
});
