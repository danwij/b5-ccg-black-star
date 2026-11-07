import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {activationSetup} from "../../../packages/rules-fixtures/src/fleet-activation-fixtures";
import {statPeer} from "../../../packages/rules-fixtures/src/faction-stat-fixtures";
import {chooseAction,conflictFor} from "../../../packages/rules-fixtures/src/passive-wave-fixtures";
import {HUMAN,NARN,must} from "../../../packages/rules-fixtures/src/helpers";
describe("Squadron targets through public MatchSession",()=>{
 it("selects a co-participant before paying the source rotation",async()=>{const s=activationSetup("owner:519"),conflict=conflictFor(s.engine,s.enemy.id,"military"),other=statPeer(s,"Narn","fleet",20,NARN);conflict.commitments.push({...conflict.commitments[0],instanceId:other.id});must(chooseAction(s.engine,HUMAN,`support:${s.fleet.id}:${conflict.id}`));s.engine.state.cursor=s.engine.state.initiative.indexOf(HUMAN);s.engine["promptAction"](false);const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic choice");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};await session.chooseLegalAction(`activate:${s.subject.id}`);expect(s.subject.rotated).toBe(false);await session.chooseLegalAction(other.id);expect(other.normalDamage).toBe(1);expect(s.enemy.normalDamage).toBe(0);expect(s.subject.rotated).toBe(true);});
});
