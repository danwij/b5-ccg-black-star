import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {setup} from "../../../packages/rules-fixtures/src/flagship-fixtures";
import {statPeer} from "../../../packages/rules-fixtures/src/faction-stat-fixtures";
import {HUMAN,must} from "../../../packages/rules-fixtures/src/helpers";

describe("Flagship transfer through public MatchSession",()=>{
 for(const decline of [false,true])it(`Ready target choice, decline=${decline}`,async()=>{
  const s=setup("owner:1132","enhancement.pride-of-the-khari"),destination=statPeer(s,"Narn","fleet",10,HUMAN);
  s.engine.state.phase="ready";for(const seat of s.engine.state.factions)seat.conflictDeclared=false;
  s.engine["promptFlagshipTransfers"]("endReady",[HUMAN]);
  const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);
  session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic decision");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};
  const option=decline?"done":s.engine.state.pending!.options.find(o=>o.id.startsWith("move:"))!.id;
  await session.chooseLegalAction(option);expect(s.subject.attachedTo).toBe(decline?s.fleet.id:destination.id);
  if(!decline)await session.chooseLegalAction("done");expect(s.engine.state.phase).not.toBe("ready");
 });
});


describe("Free repair through public MatchSession",()=>{
 it("uses the semantic repair action and public amount decision",async()=>{const s=setup("owner:444");s.fleet.normalDamage=3;s.seat.influenceRating=0;s.seat.appliedInfluence=0;s.engine.state.cursor=s.engine.state.initiative.indexOf(HUMAN);s.engine["promptAction"](false);const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic choice");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};await session.chooseLegalAction(`repair:${s.fleet.id}`);expect(s.engine.state.pending!.resume.flow).toBe("repair-amount");expect(s.fleet.rotated).toBe(false);await session.chooseLegalAction("1");expect(s.fleet.normalDamage).toBe(2);expect(s.fleet.rotated).toBe(true);expect(s.seat.appliedInfluence).toBe(0);});
});
