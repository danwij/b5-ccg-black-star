import {expect,it} from "vitest";
import {roundEventSetup} from "./round-event-fixtures";
import {put,pick,settle,action,owned,HUMAN,NARN} from "./ongoing-twenty-fixtures";
import {serviceConflict} from "./finite-services-five-fixtures";
for(const restart of [false,true]){
 it(`Final Statement copies grant only one final action and keep consumed history irreversible restart=${restart} R1 noncumulative`,()=>{
  const s=roundEventSetup("owner:10"),mage=put(s,HUMAN,s.catalog.get("owner:571")!,"innerCircle"),secondMage=put(s,HUMAN,s.make("second-final-mage","character",{intrigue:4},["Techno-mage"]),"innerCircle"),second=put(s,HUMAN,s.definition,"hand");action(s,`play:${s.subjectId}`);settle(s,restart,mage.id);action(s,`play:${second.id}`);settle(s,restart,secondMage.id);
  for(let n=0;n<20&&s.engine.state.substep!=="final-action";n++)pick(s,"pass",restart);expect(s.engine.state.substep).toBe("final-action");const plays=s.engine.state.eventPlays.filter(p=>[s.subjectId,second.id].includes(p.sourceInstanceId??""));expect(plays).toHaveLength(2);expect(plays.every(p=>!!p.irreversibleReason)).toBe(true);pick(s,"pass",restart);expect(s.engine.state.phase).not.toBe("action");expect(s.engine.state.roundFinalUsed?.actors.filter(a=>a===HUMAN)).toHaveLength(1);
 });
 it(`Final Statement future grant reverses without unrotating its paid mage restart=${restart} R1 reversals`,()=>{
  const s=roundEventSetup("owner:10"),mage=put(s,HUMAN,s.catalog.get("owner:571")!,"innerCircle");action(s,`play:${s.subjectId}`);settle(s,restart,mage.id);
  const receipt=s.engine.state.eventPlays.find(p=>p.sourceInstanceId===s.subjectId)!,counter=put(s,NARN,s.catalog.get("published.not-meant-to-be")!,"hand");action(s,`play:${counter.id}`,NARN);if(s.engine.state.pending?.options.some(o=>o.id===receipt.id))pick(s,receipt.id,restart);settle(s,restart);
  expect(s.engine.state.eventPlays.find(p=>p.id===receipt.id)!.reversed).toBe(true);expect(owned(s,mage.id).rotated).toBe(true);expect(s.seat.appliedInfluence).toBe(3);expect(s.engine["activeTurnRules"]("final-action")).toHaveLength(0);
  for(let n=0;n<20&&s.engine.state.phase==="action";n++)pick(s,"pass",restart);expect(s.engine.state.roundFinalUsed?.actors??[]).not.toContain(HUMAN);
 });
 it(`Sneak Attack reversal readies only its target and preserves the supporting action restart=${restart} R1 reversals`,()=>{
  const s=roundEventSetup("owner:1370"),fleet=put(s,HUMAN,s.make("sneak-reverse-payer","fleet",{military:10})),target=put(s,NARN,s.make("sneak-reverse-target","fleet",{military:7})),c=serviceConflict(s,"military");action(s,`support:${fleet.id}:${c.id}`);pick(s,target.id,restart);settle(s,restart);const receipt=s.engine.state.eventPlays.find(p=>p.sourceInstanceId===s.subjectId)!,counter=put(s,NARN,s.catalog.get("published.not-meant-to-be")!,"hand");
  action(s,`play:${counter.id}`,NARN);if(s.engine.state.pending?.options.some(o=>o.id===receipt.id))pick(s,receipt.id,restart);settle(s,restart);expect(s.engine.state.eventPlays.find(p=>p.id===receipt.id)!.reversed).toBe(true);expect(owned(s,target.id).rotated).toBe(false);expect(owned(s,fleet.id).rotated).toBe(true);expect(s.engine.state.conflicts.find(x=>x.id===c.id)!.commitments.some(e=>e.instanceId===fleet.id&&e.role==="support")).toBe(true);
 });
 it(`Confusion counter applies strictly more ordinary influence and continues restart=${restart} R2:p22:e4`,()=>{
  const s=roundEventSetup("owner:264");owned(s,s.seat.ambassadorInstanceId!).marks.shadow=2;
  action(s,`play:${s.subjectId}`);pick(s,"3",restart);
  while(s.engine.state.pending?.resume.flow==="continuity-rule-choice"&&s.engine.state.pending.chooserSeat!==NARN)pick(s,"decline",restart);
  expect(s.engine.state.pending?.chooserSeat).toBe(NARN);expect(s.engine.state.pending!.options.some(o=>o.id==="3")).toBe(false);const paid=s.other.appliedInfluence;pick(s,"4",restart);settle(s,restart);
  expect(s.other.appliedInfluence-paid).toBe(4);expect(s.seat.appliedInfluence).toBe(3);expect(s.engine.state.phase).toBe("action");expect(s.engine.state.roundForcedEnd).toBeUndefined();expect(s.engine.state.eventPlays.find(p=>p.sourceInstanceId===s.subjectId)?.irreversibleReason).toBeUndefined();
 });
 it(`Confusion uses Mr Morden's restricted purse only for its own application restart=${restart} R2:p22:e4/p75:e7`,()=>{
  const s=roundEventSetup("owner:264"),c=serviceConflict(s,"intrigue"),member=put(s,HUMAN,s.make("confusion-morden-member","character",{intrigue:10}));put(s,HUMAN,s.make("confusion-morden-pause","aftermath",{},[],"fixture.services.pause-aftermath"),"hand");action(s,`support:${member.id}:${c.id}`);settle(s,restart);put(s,HUMAN,s.catalog.get("owner:947")!,"innerCircle");owned(s,s.seat.ambassadorInstanceId!).marks.shadow=5;s.seat.influenceRating=3;s.seat.appliedInfluence=3;s.other.influenceRating=6;s.other.appliedInfluence=3;owned(s,s.other.ambassadorInstanceId!).marks.shadow=10;
  action(s,`play:${s.subjectId}`);expect(s.engine.state.pending!.options.some(o=>o.id==="5")).toBe(true);pick(s,"5",restart);settle(s,restart);
  expect(s.seat.appliedInfluence).toBe(3);expect(s.seat.reactionShadowUses?.reduce((n,g)=>n+g.amount,0)).toBe(5);expect(s.other.appliedInfluence).toBe(3);expect(s.engine.state.phase).not.toBe("action");
 });
 it(`Final Statement can change the later Lobbyists bid before Resolution restart=${restart} R1p22/R2:p3:e7/p72:e10`,()=>{
  const s=roundEventSetup("owner:10"),mage=put(s,HUMAN,s.catalog.get("owner:571")!,"innerCircle"),lobby=put(s,HUMAN,s.catalog.get("owner:815")!);serviceConflict(s,"intrigue");
  action(s,`play:${s.subjectId}`);settle(s,restart,mage.id);action(s,`bid:${lobby.id}`);action(s,`bid:${lobby.id}`,NARN);
  for(let n=0;n<20&&s.engine.state.substep!=="final-action";n++)pick(s,"pass",restart);
  expect(s.engine.state.pending?.resume.kind).not.toBe("lobbyists");expect(s.engine.state.pending?.chooserSeat).toBe(HUMAN);pick(s,`bid:${lobby.id}`,restart);
  expect(s.engine.state.pending?.resume.kind).toBe("lobbyists");expect(s.engine.state.pending?.chooserSeat).toBe(HUMAN);pick(s,"Human->Narn|1",restart);settle(s,restart);expect(s.engine.state.phase).not.toBe("action");expect(s.engine.state.tensions["Human->Narn"]).toBe(3);
 });
 it(`Sneak Attack negation resumes the same support exactly once restart=${restart} R1 event negation`,()=>{
  const s=roundEventSetup("owner:1370"),fleet=put(s,HUMAN,s.make("sneak-negated-payer","fleet",{military:10})),target=put(s,NARN,s.make("sneak-negated-target","fleet",{military:7})),jadoc=put(s,NARN,s.catalog.get("owner:725")!,"innerCircle"),c=serviceConflict(s,"military"),before=(s.engine.state.actionOrdinal[HUMAN]??0),paid=s.seat.appliedInfluence;
  action(s,`support:${fleet.id}:${c.id}`);pick(s,target.id,restart);expect(s.engine.state.pending?.resume.flow).toBe("card-play-negation");const response=s.engine.state.pending!.options.find(o=>o.id.startsWith(jadoc.id+"|"))!;expect(response).toBeDefined();pick(s,response.id,restart);settle(s,restart);
  expect(owned(s,jadoc.id).zone).toBe("discard");expect(owned(s,target.id).rotated).toBe(false);expect(owned(s,fleet.id).rotated).toBe(true);expect(s.subject.zone).toBe("discard");expect(s.engine.state.conflicts.find(x=>x.id===c.id)!.commitments.filter(e=>e.instanceId===fleet.id&&e.role==="support")).toHaveLength(1);expect((s.engine.state.actionOrdinal[HUMAN]??0)-before).toBe(1);expect(s.seat.appliedInfluence-paid).toBe(s.catalog.get(target.definitionId)!.printedCost);expect(s.engine.state.roundSneak).toBeUndefined();
 });
}
