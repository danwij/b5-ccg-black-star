import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {serviceSetup,put,pick,settle,action,owned,HUMAN,NARN,serviceRestart} from "./ongoing-twenty-fixtures";
import {serviceConflict} from "./finite-services-five-fixtures";
export const roundEventIds=["owner:10","owner:264","owner:1370"];
export function roundEventSetup(id:string,peer?:CardDefinition){return serviceSetup(id,peer);}
export type RoundSetup=ReturnType<typeof roundEventSetup>;
export function runRoundEvent(s:RoundSetup,restart=false){
 if(s.definition.id==="owner:10"){
  const actual=s.peer?.primaryType==="character"?put(s,HUMAN,s.peer,"innerCircle"):undefined;
  const mage=actual&&s.peer!.boldTraits.some(t=>/\bTechno-mage\b/i.test(t))?actual:put(s,HUMAN,s.catalog.get("owner:571")!,"innerCircle");
  s.seat.influenceRating=9;s.seat.appliedInfluence=0;const host=owned(s,s.hostId);host.rotated=false;
  action(s,`play:${s.subjectId}`);if(actual&&actual.id!==mage.id)expect(s.engine.state.pending!.options.some(o=>o.id===actual.id)).toBe(false);settle(s,restart,mage.id);
  expect(owned(s,mage.id).rotated).toBe(true);expect(s.seat.appliedInfluence).toBe(3);expect(s.subject.zone).toBe("discard");
  for(let n=0;n<20&&s.engine.state.substep!=="final-action";n++){const p=s.engine.state.pending;expect(p?.kind).toBe("action");pick(s,"pass",restart);}
  expect(s.engine.state.substep).toBe("final-action");expect(s.engine.state.pending?.chooserSeat).toBe(HUMAN);
  expect(s.engine.state.pending!.options.some(o=>o.id===`build:${host.id}`)).toBe(true);pick(s,`build:${host.id}`,restart);settle(s,restart);
  expect(s.seat.influenceRating).toBe(10);expect(s.engine.state.phase).not.toBe("action");expect(s.engine.state.roundFinalUsed?.actors).toContain(HUMAN);return s;
 }
 if(s.definition.id==="owner:264"){
  const ambassador=owned(s,s.seat.ambassadorInstanceId!);expect(s.engine["eventPlayLegal"](HUMAN,s.subject)).toBe(false);expect(s.subject.zone).toBe("hand");
  if(s.peer?.primaryType==="character"){
   const actual=put(s,HUMAN,s.peer),eligible=!(s.peer.printedMarks.vorlon??0)&&!s.peer.boldTraits.some(t=>/\bRanger\b/i.test(t))&&!/cannot gain (?:any )?Shadow/i.test(s.peer.printedText);
   if(eligible){s.engine["applyOps"](HUMAN,ambassador,[{op:"addMark",mark:"shadow",amount:2}],[actual.id]);expect(s.engine["markTotal"](owned(s,actual.id),"shadow")).toBe(2);}
   else{expect(s.engine["eventPlayLegal"](HUMAN,s.subject)).toBe(false);expect(s.seat.appliedInfluence).toBe(0);s.engine["removeInstance"](actual,"discard");ambassador.marks.shadow=2;}
  }else ambassador.marks.shadow=2;
  const before=s.seat.appliedInfluence;action(s,`play:${s.subjectId}`);pick(s,"3",restart);
  for(let n=0;n<15;n++){const p=s.engine.state.pending;if(!p||p.kind==="action"||p.kind==="discard"||p.kind==="buy")break;if(p.resume.flow==="continuity-rule-choice")pick(s,"decline",restart);else if(p.options.some(o=>o.id==="decline"))pick(s,"decline",restart);else break;}
  expect(s.seat.appliedInfluence-before).toBe(3);expect(s.subject.zone).toBe("discard");expect(s.engine.state.phase).not.toBe("action");expect(s.engine.state.eventPlays.find(p=>p.sourceInstanceId===s.subjectId)?.irreversibleReason).toMatch(/irreversible/i);return s;
 }
 if(s.definition.id==="owner:1370"){
  expect(s.engine["eventPlayLegal"](HUMAN,s.subject)).toBe(false);
  const attacker=put(s,HUMAN,s.make("round-sneak-payer","fleet",{military:10})),actual=s.peer?.primaryType==="fleet"?put(s,NARN,s.peer):undefined;
  const valid=actual&&s.peer!.printedCost!==null&&!s.peer!.undefinedInfluenceCost?actual:put(s,NARN,s.make("round-sneak-victim","fleet",{military:7}));
  const targetDefinition=s.catalog.get(valid.definitionId)!,cost=targetDefinition.printedCost!,c=serviceConflict(s,"military"),before=s.seat.appliedInfluence,actions=(s.engine.state.actionOrdinal[HUMAN]??0);
  action(s,`support:${attacker.id}:${c.id}`);
  if(actual&&actual.id!==valid.id)expect(s.engine.state.pending!.options.some(o=>o.id===actual.id)).toBe(false);
  for(let n=0;n<30;n++){const p=s.engine.state.pending;if(!p||p.kind==="action")break;const chosen=p.options.some(o=>o.id===valid.id)?valid.id:p.options.find(o=>o.id==="decline")?.id??p.options[0].id;pick(s,chosen,restart);}
  expect(owned(s,valid.id).rotated).toBe(true);expect(owned(s,attacker.id).rotated).toBe(true);expect(s.engine.state.conflicts.find(x=>x.id===c.id)!.commitments.some(e=>e.instanceId===attacker.id&&e.role==="support")).toBe(true);expect(s.engine.state.conflicts.find(x=>x.id===c.id)!.commitments.some(e=>e.instanceId===valid.id)).toBe(false);expect(s.subject.zone).toBe("discard");expect(s.seat.appliedInfluence-before).toBe(cost);expect((s.engine.state.actionOrdinal[HUMAN]??0)-actions).toBe(1);expect(s.engine.state.roundSneak).toBeUndefined();return s;
 }
 throw Error("Missing round-event fixture "+s.definition.id);
}
export function probeRoundEvent(d:CardDefinition,peer?:CardDefinition){return runRoundEvent(roundEventSetup(d.id,peer));}
export function propertyRoundEvent(d:CardDefinition){const s=roundEventSetup(d.id),before=s.engine.snapshot();runRoundEvent(s);const after={state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)};s.engine.restore(before);runRoundEvent(s);expect({state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)}).toEqual(after);serviceRestart(s);expect(s.engine.project(HUMAN)).toEqual(after.human);}
