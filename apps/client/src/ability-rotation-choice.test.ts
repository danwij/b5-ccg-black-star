import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {abilitySetup,playAbility,rating,HUMAN,NARN,must} from "../../../packages/rules-fixtures/src/ability-rotation-fixtures";
function sessionFor(s:ReturnType<typeof abilitySetup>,actor=HUMAN){const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId}as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(actor);session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(actor,message.command));session.observation=s.engine.project(actor);};return session;}
describe("ability rotation semantic choices",()=>{
 it("Block exposes an effect-source choice and leaves even a rotated selected teep unchanged",async()=>{
  const s=abilitySetup("owner:148");s.second.rotated=true;s.engine["promptAction"](false);const session=sessionFor(s);
  await session.chooseLegalAction(`play:${s.subject.id}`);if(s.engine.state.pending?.resume.flow==="target")await session.chooseLegalAction(s.target.id);
  expect(s.engine.state.pending?.resume.flow).toBe("event-rotation-cost");expect(session.observation!.legalActions.some(a=>a.id===s.second.id)).toBe(true);
  await session.chooseLegalAction(s.second.id);expect(s.second.rotated).toBe(true);expect(s.payer.rotated).toBe(false);expect(rating(s)).toBe(0);
 });
 it("Pain retains its source and target choice across a pending snapshot",async()=>{
  const s=abilitySetup("owner:1060");playAbility(s);s.host.printedDelta={diplomacy:-10,intrigue:-10,psi:-10,leadership:-10};s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine.state.activeSeat=HUMAN;s.engine["promptAction"](false);
  const session=sessionFor(s),plan=s.engine["abilityActionPlans"](HUMAN).find(p=>p.payer.id===s.payer.id)!;
  await session.chooseLegalAction(`ability-permission:${plan.id}:${s.payer.id}`);expect(s.engine.state.pending?.resume.flow).toBe("ability-permission-target");expect(s.payer.rotated).toBe(false);
  const snapshot=s.engine.snapshot();await session.chooseLegalAction(s.target.id);expect(s.target.rotated).toBe(true);
  s.engine.restore(snapshot);const restored=sessionFor(s);await restored.chooseLegalAction(s.host.id);expect(s.engine.state.instances[s.host.id].rotated).toBe(true);expect(s.engine.state.instances[s.target.id].rotated).toBe(false);
 });
 it("Telepath Block appears for the host's controller in another faction",async()=>{
  const s=abilitySetup("owner:1457");playAbility(s);s.payer.controllerSeat=NARN;s.engine.state.cursor=s.engine["turnOrder"]().indexOf(NARN);s.engine.state.activeSeat=NARN;s.engine.state.passMarks=[];s.engine["promptAction"](false);
  const session=sessionFor(s,NARN),plan=s.engine["abilityActionPlans"](NARN).find(p=>p.payer.id===s.payer.id)!;
  expect(session.observation!.legalActions.some(a=>a.id===`ability-permission:${plan.id}:${s.payer.id}`)).toBe(true);
  await session.chooseLegalAction(`ability-permission:${plan.id}:${s.payer.id}`);if(s.engine.state.pending?.resume.flow==="ability-permission-target")await session.chooseLegalAction(s.target.id);
  expect(s.payer.rotated).toBe(true);expect(s.subject.rotated).toBe(false);expect(s.target.rotated).toBe(true);
 });
});
