import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {racialAttackSetup,racialOption,HUMAN,NARN,must,statPeer} from "../../../packages/rules-fixtures/src/racial-attack-fixtures";
describe("Racial attack permissions through the table session",()=>{
 for(const id of ["owner:662","owner:1039"])it(`${id}: player selects a legal target from the real action menu`,async()=>{
  const s=racialAttackSetup(id),spare=statPeer(s,s.other.race,id==="owner:1039"?"fleet":"character",20,NARN);s.engine.state.cursor=s.engine.state.initiative.indexOf(HUMAN);s.engine.state.passMarks=[];s.engine["promptAction"](false);
  const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic choice");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};
  expect(session.observation.legalActions.map(a=>a.id)).toContain(racialOption(s));expect(session.observation.legalActions.map(a=>a.id)).toContain(`attack:${s.attacker.id}:${spare.id}:outside`);
  await session.chooseLegalAction(racialOption(s));expect(s.target.normalDamage).toBe(id==="owner:1039"?5:3);expect(spare.normalDamage).toBe(0);expect(s.engine.state.conflicts).toEqual([]);
 });
});
