import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {authoritySetup,HUMAN,must} from "../../../packages/rules-fixtures/src/sponsor-authority-fixtures";
describe("Sponsorship authority through the table session",()=>{
 it("Working Relationship chooses the actual ambassador, then a public foreign race",async()=>{
  const s=authoritySetup("owner:1703");s.engine.state.cursor=s.engine.state.initiative.indexOf(HUMAN);s.engine["promptAction"](false);
  const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);
  session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic choice");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};
  await session.chooseLegalAction(`sponsor:${s.subject.id}`);
  for(let n=0;n<3;n++){const p=s.engine.state.pending;if(p?.resume.flow==="sponsor-pick"||p?.resume.flow==="attach-enhancement")await session.chooseLegalAction(s.sponsor.id);else break;}
  expect(s.engine.state.pending?.resume.flow).toBe("sponsorship-race");expect(s.engine.state.pending!.options.some(o=>o.id==="Human")).toBe(false);
  await session.chooseLegalAction("Minbari");expect(s.subject.attachedTo).toBe(s.sponsor.id);expect(s.subject.chosenSponsorshipRace).toBe("Minbari");
 });
});
