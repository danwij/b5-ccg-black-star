import {describe,it,expect} from "vitest";
import {catalogMap} from "@b5/card-catalog";
import {injectCard} from "../../../packages/rules-fixtures/src/card-matrix/inject";
import {MatchSession} from "./match-session";
import {protectionSetup} from "../../../packages/rules-fixtures/src/damage-protection-fixtures";
import {HUMAN,NARN,must} from "../../../packages/rules-fixtures/src/helpers";

describe("Damage protection through MatchSession (public protection decisions)",()=>{
 for(const decline of [false,true])it(`Lennier: public recipient choice, decline=${decline}`,async()=>{
  const s=protectionSetup();s.engine.state.cursor=s.engine.state.initiative.indexOf(NARN);s.engine["promptAction"](false);
  const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(NARN);let actor=NARN;
  session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic decision");must(s.engine.apply(actor,message.command));session.observation=s.engine.project(actor);};
  await session.chooseLegalAction(`attack:${s.attacker.id}:${s.target.id}:${s.conflict.id}`);expect(s.engine.state.pending?.chooserSeat).toBe(HUMAN);expect(s.attacker.normalDamage).toBe(0);
  actor=HUMAN;session.observation=s.engine.project(HUMAN);await session.chooseLegalAction(decline?"decline":`${s.subject.id}|${s.subject.id}`);
  expect(s.target.normalDamage).toBe(decline?5:0);expect(s.attacker.normalDamage).toBe(9);expect(s.subject.rotated).toBe(!decline);expect(s.engine.state.attackDamageBatch).toBeUndefined();
 });
});

describe("All-damage protection through MatchSession",()=>{
 it("plays a non-attack event and lets the opposing starting NaFar protect its recipient",async()=>{const s=protectionSetup("owner:959"),event=injectCard(s.engine,NARN,catalogMap().get("fixture.event.direct-damage-five")!,"hand");s.engine.state.cursor=s.engine.state.initiative.indexOf(NARN);s.engine["promptAction"](false);const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;let actor=NARN;session.observation=s.engine.project(actor);session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic decision");must(s.engine.apply(actor,message.command));session.observation=s.engine.project(actor);};await session.chooseLegalAction(`play:${event.id}`);if(s.engine.state.pending?.resume.flow==="target")await session.chooseLegalAction(s.target.id);expect(s.engine.state.pending?.resume.flow).toBe("damage-command-protection");actor=HUMAN;session.observation=s.engine.project(actor);await session.chooseLegalAction(`${s.subject.id}|${s.target.id}`);expect(s.engine.state.instances[s.target.id].normalDamage).toBe(2);expect(s.engine.state.instances[s.subject.id].rotated).toBe(true);expect(s.engine.state.instances[event.id].zone).toBe("discard");});
});
