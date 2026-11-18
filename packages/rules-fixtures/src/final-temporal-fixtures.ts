import {expect} from "vitest";
import {finalTemporalCopyrightOracle} from "./final-temporal-copyright-oracle";
import type {CardDefinition} from "@b5/rules-api";
import {serviceSetup,serviceChoice,serviceRestart,HUMAN,NARN,chooseAction} from "./finite-services-five-fixtures";
import {action,pick,put,owned,declare,settle} from "./ongoing-twenty-fixtures";
import {declareReverseEngineeringPeer} from "./reverse-engineering-peer-fixture";

export const finalTemporalIds=["owner:1138","owner:1511"];
function nextChoice(s:ReturnType<typeof serviceSetup>,restart=false){
 const p=s.engine.state.pending;if(!p)throw new Error(`Missing temporal continuation ${s.engine.state.phase}/${s.engine.state.substep}`);
 const preferred=["pass","decline","done","ready","release","draw"].find(id=>p.options.some(o=>o.id===id));
 const ids=preferred?[preferred]:p.options.slice(0,Math.max(1,p.min)).map(o=>o.id);
 const result=serviceChoice(s,ids,restart);expect(result.ok,JSON.stringify({flow:p.resume.flow,ids,result})).toBe(true);
}
export function endActionRound(s:ReturnType<typeof serviceSetup>,restart=false){for(let n=0;n<40&&s.engine.state.phase==="action";n++)nextChoice(s,restart);expect(s.engine.state.phase).not.toBe("action");}
export function nextActionRound(s:ReturnType<typeof serviceSetup>,turn:number,restart=false,declareId?:string|string[]){for(let n=0;n<180;n++){if(s.engine.state.phase==="action"&&s.engine.state.turn>turn)return;const p=s.engine.state.pending;const candidate=(Array.isArray(declareId)?declareId:[declareId]).find(id=>id&&p?.options.some(o=>o.id===`declare:${id}`));if(candidate)pick(s,`declare:${candidate}`,restart);else nextChoice(s,restart);}throw new Error("The postponed conflict did not reach the next Action round.");}

export function temporalSetup(id:string){return serviceSetup(id);}
export function runProlonged(s:ReturnType<typeof serviceSetup>,restart=false,peer?:CardDefinition){
 s.seat.influenceRating=10;s.other.influenceRating=10;
 const definition=peer?.primaryType==="conflict"?peer:s.catalog.get("fixture.conflict.diplomacy")!;
 const printedDiplomacy=definition.subtypes.some(t=>t.toLowerCase()==="diplomacy")||definition.id==="fixture.conflict.diplomacy";
 let laterPhysical:ReturnType<typeof put>|undefined;
 if(peer&&!printedDiplomacy){
  if(peer.id==="owner:1006"){const hidden=put(s,NARN,s.make("temporal-hidden","contingency"));hidden.faceDown=true;hidden.attachedTo=s.other.ambassadorInstanceId;}
  if(peer.id==="owner:110")put(s,NARN,s.make("temporal-pawns-target","character",{intrigue:4}));
  if(peer.id==="owner:153")put(s,NARN,s.make("temporal-jumpgate-target","location",{military:4}));
  if(peer.id==="owner:1537")put(s,HUMAN,s.catalog.get("fixture.conflict.diplomacy")!,"discard");
  if(peer.id==="owner:317"){s.host.marks.destiny=5;const target=Array.from(s.catalog.values()).find(d=>d.name==="Kosh Naranek")!;put(s,NARN,target);}
  const other=put(s,HUMAN,peer,"hand");
  if(peer.id==="owner:1250")declareReverseEngineeringPeer(s,"temporal-reverse",other,restart);else declare(s,other.id,restart,NARN);const before=s.seat.appliedInfluence;
  expect(chooseAction(s.engine,HUMAN,`play:${s.subjectId}`).ok).toBe(false);
  expect(s.seat.appliedInfluence).toBe(before);expect(s.subject.zone).toBe("hand");
  s.engine.state.pending=null;s.engine["promptAction"](false);
  // The real sampled non-Diplomacy conflict is the rejected target; keep a
  // genuine positive witness in this same game rather than accepting rejection.
  laterPhysical=put(s,HUMAN,s.catalog.get("fixture.conflict.diplomacy")!,"hand");const earlierTurn=s.engine.state.turn;endActionRound(s,restart);nextActionRound(s,earlierTurn,restart,laterPhysical.id);
 }
 const physical=laterPhysical??put(s,HUMAN,definition,"hand");
 const conflict=laterPhysical?s.engine.state.conflicts.find(c=>c.cardInstanceId===physical.id&&c.status==="initiated")!:declare(s,physical.id,restart,NARN),supporter=put(s,HUMAN,s.make("temporal-supporter","character",{diplomacy:8})),opponent=put(s,NARN,s.make("temporal-opponent","character",{diplomacy:3}));
 action(s,`support:${supporter.id}:${conflict.id}`);settle(s,restart);
 action(s,`oppose:${opponent.id}:${conflict.id}`,NARN);settle(s,restart);
 const paid=s.seat.appliedInfluence,turn=s.engine.state.turn,totals=s.engine["conflictStrength"](conflict);
 action(s,`play:${s.subjectId}`);settle(s,restart,conflict.id);
 expect(s.seat.appliedInfluence-paid).toBe(3);expect(s.subject.zone).toBe("discard");
 endActionRound(s,restart);
 const old=s.engine.state.conflicts.find(c=>c.id===conflict.id)!;
 expect(old.status).toBe("postponed");expect(old.won).toBeNull();expect(owned(s,physical.id).zone).toBe("support");
 expect(old.support).toBe(totals.support);expect(old.opposition).toBe(totals.opposition);
 const additional=[put(s,HUMAN,s.catalog.get("fixture.conflict.psi")!,"hand"),put(s,HUMAN,s.catalog.get("fixture.conflict.military")!,"hand")];
 nextActionRound(s,turn,restart,additional.map(c=>c.id));
 const record=s.engine.state.prolongedTalks!.find(r=>r.conflictId===old.id)!;
 const fresh=s.engine.state.conflicts.find(c=>c.id===record.reinitiatedConflictId)!;
 expect(fresh.id).not.toBe(old.id);expect(fresh.cardInstanceId).toBe(physical.id);expect(fresh.commitments).toEqual([]);
 expect(fresh.initiatedTurn).toBe(turn+1);expect(fresh.initiatedPhase).toBe("conflict");
 expect(s.engine["conflictStrength"](fresh)).toMatchObject({support:totals.support,opposition:totals.opposition,opposingParticipants:0});
 for(const card of additional)expect(s.engine.state.conflicts.some(c=>c.cardInstanceId===card.id&&c.declaredTurn===s.engine.state.turn)).toBe(true);
 expect(s.seat.extraCardConflictsUsed).toBe(1);
 // Removing an old participant cannot erase its frozen prior-turn contribution.
 s.engine["removeInstance"](owned(s,opponent.id),"discard");
 expect(s.engine["conflictStrength"](fresh).opposition).toBe(totals.opposition);
 action(s,`support:${supporter.id}:${fresh.id}`);settle(s,restart);
 expect(s.engine["conflictStrength"](fresh).support).toBe(totals.support+8);
 endActionRound(s,restart);
 expect(s.engine.state.conflicts.find(c=>c.id===fresh.id)?.status).toBe("resolved");
 return s;
}

export function runThirdAge(s:ReturnType<typeof serviceSetup>,restart=false,peer?:CardDefinition,firstYear=2000,secondYear=1999){
 const subject=s.subjectId,before=s.engine["hand"](HUMAN).length;
 const first=peer??{...s.make("third-age-first"),printingCopyrightYear:firstYear};
 const definitions=[first,{...s.make("third-age-second"),printingCopyrightYear:secondYear},{...s.make("third-age-extra-one"),printingCopyrightYear:1997},{...s.make("third-age-extra-two"),printingCopyrightYear:2000}];
 const cards=definitions.map(d=>put(s,HUMAN,d,"deck"));
 for(const card of s.engine["deck"](HUMAN))if(!cards.some(c=>c.id===card.id))s.engine["moveZone"](card,"removed");
 s.engine["setDeckOrder"](HUMAN,cards.map(c=>c.id));
 const expectedFour=firstYear>=1999&&secondYear>=1999;
 action(s,`play:${subject}`);
 if(!expectedFour){
  expect(s.engine.state.pending?.resume.flow).toBe("third-age-order");
  const other=s.engine.project(NARN).pending;expect(other?.decision).toBeNull();
  pick(s,cards[0].id,restart);
  expect(s.engine["deck"](HUMAN).slice(0,2).map(c=>c.id)).toEqual(cards.slice(0,2).map(c=>c.id));
  expect(s.engine["hand"](HUMAN).length).toBe(before-1);
 }else{
  settle(s,restart);expect(s.engine["hand"](HUMAN).length).toBe(before+3);
  for(const card of cards)expect(owned(s,card.id).zone).toBe("hand");
 }
 expect(owned(s,subject).zone).toBe("discard");
 expect(s.engine.state.eventPlays.find(p=>p.sourceInstanceId===subject)?.irreversibleReason).toContain("Private");
 return s;
}

export function probeFinalTemporal(card:CardDefinition,peer?:CardDefinition){
 const s=temporalSetup(card.id);
 if(card.id==="owner:1138")return runProlonged(s,false,peer);
 // This table is an independent checkpoint of the owner-approved edition
 // classification for all printings, populated by the reviewed batch oracle.
 const expected=peer?FINAL_COPYRIGHT_ORACLE[peer.id]:2000;
 if(peer&&expected===undefined)throw new Error(`Review the physical copyright oracle for ${peer.id}`);
 return runThirdAge(s,false,peer,expected);
}
export const FINAL_COPYRIGHT_ORACLE=finalTemporalCopyrightOracle;
export function propertyFinalTemporal(card:CardDefinition){
 const s=temporalSetup(card.id),before=s.engine.snapshot();
 const run=()=>card.id==="owner:1138"?runProlonged(s):runThirdAge(s);
 run();const after={state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)};
 s.engine.restore(before);run();expect({state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)}).toEqual(after);
 serviceRestart(s);expect(s.engine.project(HUMAN)).toEqual(after.h);
}
