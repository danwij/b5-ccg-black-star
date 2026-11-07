import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {corpsSetup,attackConflict,HUMAN,NARN,must} from "../../../packages/rules-fixtures/src/corps-combat-fixtures";
describe("Telepath Hunter public combat choice",()=>{
 it("lets the defender select Intrigue as Psi without spending the attacker's opportunity early",async()=>{
  const s=corpsSetup("owner:1459");s.subject.controllerSeat=NARN;s.enemy.controllerSeat=HUMAN;const conflict=attackConflict(s,s.subject);s.enemy.rotated=false;
  s.engine.state.cursor=s.engine.state.initiative.indexOf(HUMAN);s.engine["promptAction"](false);
  const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);
  session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected command");must(s.engine.apply(s.engine.state.pending!.chooserSeat,message.command));session.observation=s.engine.project(s.engine.state.pending!.chooserSeat??HUMAN);};
  await session.chooseLegalAction(`attack:${s.enemy.id}:${s.subject.id}:${conflict.id}`);expect(s.enemy.rotated).toBe(false);expect(s.engine.state.pending!.chooserSeat).toBe(NARN);
  session.observation=s.engine.project(NARN);await session.chooseLegalAction("intrigue");expect(s.enemy.normalDamage).toBe(5);expect(s.enemy.rotated).toBe(true);
 });
});
