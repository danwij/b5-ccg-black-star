import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {specialSetup,specialOption,HUMAN,NARN,must} from "../../../packages/rules-fixtures/src/special-attack-fixtures";
describe("Special attack through MatchSession",()=>{
 it("TuPari lets the opponent choose a tied highest ability before paying",async()=>{
  const s=specialSetup("owner:1568"),d=s.engine["deps"].catalog.get(s.target.definitionId)!;s.engine["deps"].catalog.set(d.id,{...d,printedAbilities:{intrigue:10,diplomacy:10}});
  s.engine.state.cursor=s.engine.state.initiative.indexOf(HUMAN);s.engine["promptAction"](false);
  const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);let actor=HUMAN;
  session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic choice");must(s.engine.apply(actor,message.command));session.observation=s.engine.project(actor);};
  await session.chooseLegalAction(specialOption(s));expect(s.engine.state.pending?.chooserSeat).toBe(NARN);expect(s.seat.appliedInfluence).toBe(0);
  actor=NARN;session.observation=s.engine.project(NARN);await session.chooseLegalAction("intrigue");expect(s.seat.appliedInfluence).toBe(8);expect(s.attacker.rotated).toBe(true);
 });
});
