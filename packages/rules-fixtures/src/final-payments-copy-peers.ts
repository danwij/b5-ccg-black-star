import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {currentAbility} from "../../engine-kernel/src/stats";
import {serviceConflict,type ServiceSetup} from "./finite-services-five-fixtures";
import {put,pick,settle,owned,HUMAN,NARN,serviceRestart} from "./ongoing-twenty-fixtures";
import {paymentsCopySetup,command,choosePayment,sponsorPremonition,nativeChipBuild,nativeCorporationLoan,nativeCoincidenceContact,nativePremonitionContact,chipForeignNeighbor,coincidenceAbsentHistory,premonitionSponsorRestrictions,corporationRefusal} from "./final-payments-copy-fixtures";
export const finalPaymentsCopyIds=["owner:240","owner:295","owner:707","owner:1128"];

function nativeScenario(s:ServiceSetup) {
  switch(s.definition.id){
    case "owner:295":return nativeChipBuild(false,false,s);
    case "owner:707":return nativeCorporationLoan(false,false,s);
    case "owner:240":return nativeCoincidenceContact(false,s);
    default:return nativePremonitionContact(false,true,s);
  }
}
function finishChoices(s:ServiceSetup,preferred:string[]=[],stop?:()=>boolean) {
  for(let n=0;n<100;n++){
    if(stop?.())return;
    const pending=s.engine.snapshot().pending;
    if(!pending||pending.kind==="action"||pending.kind==="aftermath")return;
    const id=preferred.find(id=>pending.options.some(o=>o.id===id))??pending.options.find(o=>o.id==="decline"||o.id==="keep"||o.id==="self")?.id??pending.options[0].id;
    if(pending.min>1)pick(s,pending.options.slice(0,pending.min).map(o=>o.id));
    else pick(s,id);
  }
  throw new Error("The actual peer continuation did not finish.");
}
function paymentPeer(subject:string,peer:CardDefinition) {
  const s=paymentsCopySetup(subject,peer);
  command(s,`sponsor:${s.subjectId}`);finishChoices(s,[s.hostId,HUMAN]);
  s.host.rotated=false;
  const payer=put(s,HUMAN,peer,"hand");
  const acolyte=put(s,HUMAN,s.catalog.get("owner:30")!);
  const targetDefinition={...s.make("payment-peer-Minbari","character",{diplomacy:4}),printedRace:"Minbari",printedCost:3};
  const target=put(s,HUMAN,targetDefinition,"hand"),before=s.seat.appliedInfluence,foreign=s.other.appliedInfluence;
  command(s,`sponsor:${target.id}`);
  for(let n=0;n<80;n++){
    const pending=s.engine.snapshot().pending;
    if(!pending||pending.kind==="action")break;
    const kind=s.engine.state.continuityRuleChoice?.kind;
    let option:string;
    if(pending.resume.flow==="sponsor-pick")option=s.hostId;
    else if(pending.resume.flow==="acolyte-use")option=pending.options.some(o=>o.id===acolyte.id)?acolyte.id:"decline";
    else if(pending.resume.flow==="acolyte-discard")option=payer.id;
    else if(kind==="credit-chip")option="discard";
    else if(kind==="corporation-request")option=JSON.stringify([NARN,4]);
    else if(kind==="corporation-willing")option="gift";
    else option=pending.options.find(o=>o.id==="decline")?.id??pending.options[0].id;
    pick(s,option);
  }
  expect(owned(s,payer.id).zone).toBe("discard");
  expect(owned(s,payer.id).definitionId).toBe(peer.id);
  expect(owned(s,acolyte.id).rotated).toBe(true);
  expect(owned(s,target.id).zone).toBe("support");
  expect(s.host.rotated).toBe(true);
  // R1 foreign character: printed3 doubles to6; one real Acolyte discard reduces2.
  expect(s.seat.appliedInfluence-before).toBe(subject==="owner:295"?2:0);
  expect(s.other.appliedInfluence-foreign).toBe(subject==="owner:707"?4:0);
  if(subject==="owner:295")expect(s.subject.zone).toBe("discard");
  else expect(s.engine.state.paymentReceipts?.at(-1)).toEqual(expect.objectContaining({actor:HUMAN,payer:NARN,amount:4}));
  return s;
}
interface EventCase {original:string[];copy:string[];paid:number;verify:(premonition:boolean)=>void}
function eventCase(s:ServiceSetup,peer:CardDefinition):EventCase {
  if(peer.id==="owner:274"){
    const before=s.engine.state.vorlonInfluence;
    return {original:[s.other.ambassadorInstanceId!],copy:[s.hostId],paid:1,verify:prem=>{
      expect(s.engine["markTotal"](s.host,"vorlon")).toBe(1);
      expect(s.engine["markTotal"](owned(s,s.other.ambassadorInstanceId!),"vorlon")).toBe(prem?0:1);
      expect(s.engine.state.vorlonInfluence).toBe(before+(prem?1:2));
    }};
  }
  if(peer.id==="owner:1"){
    const rotators=[HUMAN,NARN].map(actor=>put(s,actor,s.make("copy-nightwatch-"+actor,"character",{intrigue:4},["Nightwatch"])));
    const draws=[HUMAN,NARN].map(actor=>(["character","group"] as const).map(type=>put(s,actor,s.make("copy-nightwatch-"+actor+"-"+type,type,{},["Nightwatch"]),"deck")));
    return {original:[rotators[1].id],copy:[rotators[0].id],paid:3,verify:prem=>{
      expect(owned(s,rotators[0].id).rotated).toBe(true);
      expect(owned(s,rotators[1].id).rotated).toBe(true);
      for(const card of draws[0])expect(owned(s,card.id).zone).toBe("hand");
      for(const card of draws[1])expect(owned(s,card.id).zone).toBe(prem?"deck":"hand");
    }};
  }
  if(peer.id==="owner:1282"){
    const decks=[HUMAN,NARN].map(actor=>Array.from({length:6},(_,index)=>put(s,actor,s.make("copy-direction-"+actor+"-"+index,index===2||index===4?"agenda":"character",{}),"deck")));
    for(const [index,actor] of [HUMAN,NARN].entries())s.engine.state.deckOrder[actor]=decks[index].map(card=>card.id);
    return {original:["3"],copy:["3"],paid:3,verify:prem=>{
      expect(owned(s,decks[0][2].id).zone).toBe("hand");
      expect(owned(s,decks[0][4].id).zone).toBe("deck"); // Premium6 must not become six cards of effect.
      expect(owned(s,decks[1][2].id).zone).toBe(prem?"deck":"hand");
    }};
  }
  const first=serviceConflict(s,"diplomacy"),second=serviceConflict(s,"diplomacy");second.initiatorSeat=HUMAN;
  if(peer.id==="owner:1104"){
    const firstMember=put(s,NARN,s.make("copy-keeps-first","character",{diplomacy:7})),secondMember=put(s,HUMAN,s.make("copy-keeps-second","character",{diplomacy:7}));
    command(s,`support:${firstMember.id}:${first.id}`,NARN);finishChoices(s);
    command(s,`support:${secondMember.id}:${second.id}`);finishChoices(s);
    return {original:[first.id],copy:[second.id],paid:1,verify:prem=>{
      expect(s.engine["markTotal"](owned(s,secondMember.id),"strife")).toBe(1);
      expect(s.engine["markTotal"](owned(s,firstMember.id),"strife")).toBe(prem?0:1);
    }};
  }
  if(peer.id!=="owner:1563")throw new Error("An actual final event peer needs a reviewed native recipe: "+peer.id);
  s.host.marks.conspiracy=2;owned(s,s.other.ambassadorInstanceId!).marks.conspiracy=2;
  const firstOpponent=put(s,HUMAN,s.make("copy-triple-first","character",{diplomacy:6})),secondOpponent=put(s,NARN,s.make("copy-triple-second","character",{diplomacy:6}));
  command(s,`oppose:${firstOpponent.id}:${first.id}`);finishChoices(s);
  command(s,`oppose:${secondOpponent.id}:${second.id}`,NARN);finishChoices(s);
  return {original:[firstOpponent.id,"decline"],copy:[secondOpponent.id,"decline"],paid:0,verify:prem=>{
    expect(s.engine.state.conflicts.find(c=>c.id===second.id)?.commitments.find(c=>c.instanceId===secondOpponent.id)?.role).toBe("support");
    expect(s.engine.state.conflicts.find(c=>c.id===first.id)?.commitments.find(c=>c.instanceId===firstOpponent.id)?.role).toBe(prem?"oppose":"support");
    expect(s.engine["markTotal"](s.host,"conspiracy")).toBe(0);
  }};
}
function eventPeer(subject:string,peer:CardDefinition) {
  const s=paymentsCopySetup(subject,peer),recipe=eventCase(s,peer),prem=subject==="owner:1128";
  const stored=prem?sponsorPremonition(s,false,true,peer):undefined;
  const before=s.seat.appliedInfluence,other=s.other.appliedInfluence;
  const original=put(s,NARN,peer,"hand");
  command(s,`play:${original.id}`,NARN);
  finishChoices(s,recipe.original,()=>prem&&s.engine.state.pending?.resume.flow==="card-play-negation");
  if(prem){
    choosePayment(s,`${s.subjectId}|premonition`);
    choosePayment(s,"play");
    finishChoices(s,recipe.copy);
    expect(s.subject.zone).toBe("discard");
    expect(owned(s,stored!.id).zone).toBe("discard");
  }else{
    const play=s.engine.state.eventPlays.find(p=>p.sourceInstanceId===original.id)!;
    expect(play.influencePaid).toBe(recipe.paid);
    command(s,`play:${s.subjectId}`);
    if(s.engine.state.pending?.resume.flow==="final-event-copy")pick(s,play.id);
    finishChoices(s,recipe.copy);
    expect(s.subject.zone).toBe("discard");
  }
  expect(s.seat.appliedInfluence-before).toBe(prem?0:recipe.paid+3);
  expect(s.other.appliedInfluence-other).toBe(recipe.paid);
  recipe.verify(prem);
  return s;
}
function discardPeer(subject:string,peer:CardDefinition) {
  const s=paymentsCopySetup(subject,peer),prem=subject==="owner:1128",event=s.catalog.get("owner:1715")!;
  s.host.marks.vorlon=1;owned(s,s.other.ambassadorInstanceId!).marks.vorlon=1;
  for(const card of Object.values(s.engine.state.instances))if(card.zone==="discard"&&card.ownerSeat===HUMAN)s.engine["moveZone"](card,"removed");
  const actual=put(s,HUMAN,peer,"discard");
  if(!prem)put(s,HUMAN,s.make("copy-discard-companion"),"discard");
  for(let n=0;n<2;n++)put(s,NARN,s.make("copy-original-discard-"+n),"discard");
  const stored=prem?sponsorPremonition(s,false,true,event):undefined;
  const before=s.seat.appliedInfluence,original=put(s,NARN,event,"hand");
  command(s,`play:${original.id}`,NARN);
  if(prem){
    finishChoices(s,[],()=>s.engine.state.pending?.resume.flow==="card-play-negation");
    choosePayment(s,`${s.subjectId}|premonition`);choosePayment(s,"play");finishChoices(s);
    expect(s.subject.zone).toBe("deck"); // It was discarded by its own instruction, then selected from the exact two-card pile.
    expect(owned(s,stored!.id).zone).toBe("discard");
  }else{
    finishChoices(s);
    const play=s.engine.state.eventPlays.find(p=>p.sourceInstanceId===original.id)!;
    command(s,`play:${s.subjectId}`);
    if(s.engine.state.pending?.resume.flow==="final-event-copy")pick(s,play.id);
    finishChoices(s);
    expect(s.subject.zone).toBe("discard");
  }
  expect(owned(s,actual.id).zone).toBe("deck");
  expect(owned(s,actual.id).definitionId).toBe(peer.id);
  expect(s.engine.state.deckOrder[HUMAN]).toContain(actual.id);
  expect(s.seat.appliedInfluence-before).toBe(prem?0:4);
  return s;
}
export function probeFinalPaymentsCopy(definition:CardDefinition,peer?:CardDefinition) {
  if(!peer)return nativeScenario(paymentsCopySetup(definition.id));
  if(definition.id==="owner:295"||definition.id==="owner:707")return paymentPeer(definition.id,peer);
  return peer.primaryType==="event"?eventPeer(definition.id,peer):discardPeer(definition.id,peer);
}
export function probeFinalPaymentsIllegal(definition:CardDefinition) {
  if(definition.id==="owner:295")return chipForeignNeighbor();
  if(definition.id==="owner:240")return coincidenceAbsentHistory();
  if(definition.id==="owner:1128")return premonitionSponsorRestrictions();
  return corporationRefusal();
}
export function propertyFinalPaymentsCopy(definition:CardDefinition) {
  const s=paymentsCopySetup(definition.id),engine=s.engine,before=engine.snapshot();
  nativeScenario(s);
  expect(s.engine).toBe(engine);
  const after={state:engine.snapshot(),human:engine.project(HUMAN),narn:engine.project(NARN)};
  engine.restore(before);nativeScenario(s);
  expect(s.engine).toBe(engine);
  expect({state:engine.snapshot(),human:engine.project(HUMAN),narn:engine.project(NARN)}).toEqual(after);
  serviceRestart(s);expect(s.engine.project(HUMAN)).toEqual(after.human);expect(s.engine.project(NARN)).toEqual(after.narn);
}
