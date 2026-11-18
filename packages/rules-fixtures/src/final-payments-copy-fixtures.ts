import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {serviceSetup,put,action,pick,settle,owned,HUMAN,NARN,serviceRestart,chooseAction} from "./ongoing-twenty-fixtures";
import type {ServiceSetup} from "./finite-services-five-fixtures";
import {capturePublicState} from "../../engine-kernel/src/public-state-reconstruction";
export const finalPaymentsCopyIds=["owner:240","owner:295","owner:707","owner:1128"];
const refs:Record<string,string>={"owner:240":"event.coincidence","owner:295":"enhancement.credit-chip","owner:707":"group.interstellar-corporation","owner:1128":"enhancement.premonition"};
export function paymentsCopySetup(id:string,peer?:CardDefinition):ServiceSetup {
  const s=serviceSetup(id,peer);
  for(const [cardId,ref] of Object.entries(refs)){
    const definition=s.catalog.get(cardId)!;
    s.catalog.set(cardId,{...definition,behaviorRefsByRuleset:{"published-original-v1":ref}});
  }
  return s;
}
export function command(s:ServiceSetup,id:string,actor=HUMAN) {
  s.engine.state.actionOpportunitySeat=actor;
  const result=chooseAction(s.engine,actor,id);
  const evidence=result.ok?result:{result,phase:s.engine.state.phase,opportunity:s.engine.state.actionOpportunitySeat,since:s.engine.state.lastChanceSequence[actor],events:s.engine.state.eventPlays.map(p=>({id:p.id,sequence:p.sequence,paid:p.influencePaid,effective:p.effectiveDefinition?.name,application:p.applicationContext})),characters:Object.values(s.engine.state.instances).filter(c=>c.controllerSeat===actor&&["support","innerCircle"].includes(c.zone)&&s.catalog.get(c.definitionId)?.primaryType==="character").map(c=>({id:c.id,rotated:c.rotated,neutralized:c.neutralized,neutralizedAtTurn:c.neutralizedAtTurn,traits:s.catalog.get(c.definitionId)?.boldTraits}))};
  expect(result.ok,JSON.stringify(evidence)).toBe(true);
}
export function choosePayment(s:ServiceSetup,id:string,restart=false) {
  const pending=s.engine.snapshot().pending;
  expect(pending?.options.some(o=>o.id===id),JSON.stringify(pending)).toBe(true);
  pick(s,id,restart);
}
export function nativeChipBuild(restart=false,decline=false,setup?:ServiceSetup) {
  const s=setup??paymentsCopySetup("owner:295");
  action(s,`sponsor:${s.subjectId}`);settle(s,restart,s.hostId);
  expect(s.subject.attachedTo).toBe(s.hostId);
  expect(s.seat.appliedInfluence).toBe(5);
  s.seat.influenceRating=9;s.seat.appliedInfluence=8;
  s.host.rotated=false;
  command(s,`build:${s.hostId}`);
  choosePayment(s,decline?"keep":"discard",restart);
  if(!decline){
    settle(s,restart);
    expect(s.seat.appliedInfluence).toBe(9);
    expect(s.seat.influenceRating).toBe(10);
    expect(s.host.rotated).toBe(true);
    expect(s.subject.zone).toBe("discard");
    expect(s.engine.state.paymentReceipts?.at(-1)).toEqual(expect.objectContaining({actor:HUMAN,payer:HUMAN,amount:1,discount:2,characterId:s.hostId}));
  }
  return s;
}
export function chipForeignNeighbor(restart=false) {
  const s=paymentsCopySetup("owner:295");
  action(s,`sponsor:${s.subjectId}`);settle(s,restart,s.hostId);
  const other=put(s,HUMAN,s.make("chip-neighbor-IC"),"innerCircle");
  s.seat.influenceRating=9;s.seat.appliedInfluence=8;
  const before=structuredClone({chip:s.subject,host:s.host,other,paid:s.seat.appliedInfluence});
  const result=chooseAction(s.engine,HUMAN,`build:${other.id}`);
  expect(result.ok).toBe(false);
  expect({chip:s.subject,host:s.host,other:owned(s,other.id),paid:s.seat.appliedInfluence}).toEqual(before);
  if(restart){serviceRestart(s);expect(s.subject.zone).toBe("support");}
  return s;
}
function gainThree(s:ServiceSetup,actor:string) {
  const event=put(s,actor,s.make("corporation-gain-"+s.engine.state.nextSerial,"event",{},[],"fixture.mobilization.gain-three"),"hand");
  command(s,`play:${event.id}`,actor);settle(s);
}
function trivial(s:ServiceSetup,actor:string,target:string,restart=false) {
  const event=put(s,actor,s.catalog.get("owner:1564")!,"hand");
  command(s,`play:${event.id}`,actor);
  if(s.engine.snapshot().pending?.resume.flow==="target")pick(s,target,restart);
  return event;
}
export function nativeCorporationLoan(restart=false,reimburse=false,setup?:ServiceSetup) {
  const s=setup??paymentsCopySetup("owner:707");
  action(s,`sponsor:${s.subjectId}`);settle(s,restart,s.hostId);
  expect(s.subject.zone).toBe("support");
  expect(s.seat.appliedInfluence).toBe(4);
  const rating=s.other.influenceRating;
  gainThree(s,NARN);
  s.seat.appliedInfluence=s.seat.influenceRating;
  const event=trivial(s,HUMAN,s.other.ambassadorInstanceId!,restart);
  choosePayment(s,JSON.stringify([NARN,9]),restart);
  choosePayment(s,"require",restart);
  choosePayment(s,"accept",restart);
  settle(s,restart);
  expect(s.other.influenceRating).toBe(rating);
  expect(s.other.appliedInfluence).toBe(6); // Nine applied, then the target loses three applied influence first (R1 p8).
  expect(s.seat.appliedInfluence).toBe(s.seat.influenceRating);
  expect(owned(s,event.id).zone).toBe("discard");
  const debt=s.engine.state.corporateDebts!.at(-1)!;
  expect(debt).toEqual(expect.objectContaining({borrower:HUMAN,lender:NARN,amount:9,turn:s.engine.state.turn,settled:false}));
  expect(s.engine.state.paymentReceipts!.at(-1)).toEqual(expect.objectContaining({actor:HUMAN,payer:NARN,amount:9}));
  if(reimburse){
    s.engine["removeInstance"](s.subject,"discard");
    s.engine.state.turn++;
    s.engine.state.factions.forEach(f=>f.appliedInfluence=0);
    const human=s.seat.influenceRating;
    gainThree(s,HUMAN);
    trivial(s,NARN,s.seat.ambassadorInstanceId!,restart);
    choosePayment(s,"require",restart);
    settle(s,restart);
    expect(s.seat.influenceRating).toBe(human);
    expect(s.seat.appliedInfluence).toBe(6); // Reimbursement applies nine before Trivial Gains removes three applied tokens.
    expect(s.other.appliedInfluence).toBe(0);
    expect(s.engine.state.paymentReceipts!.at(-1)).toEqual(expect.objectContaining({actor:NARN,payer:HUMAN,amount:9}));
    expect(s.engine.state.corporateDebts!.find(d=>d.id===debt.id)?.settled).toBe(true);
  }
  return s;
}

function playContact(s:ServiceSetup,actor:string,target:string,restart=false) {
  const card=put(s,actor,s.catalog.get("owner:274")!,"hand");
  command(s,`play:${card.id}`,actor);
  if(s.engine.snapshot().pending?.resume.flow==="target")pick(s,target,restart);
  return card;
}
export function nativeCoincidenceContact(restart=false,setup?:ServiceSetup) {
  const s=setup??paymentsCopySetup("owner:240");
  const vorlonBefore=s.engine.state.vorlonInfluence;
  const original=playContact(s,NARN,s.other.ambassadorInstanceId!,restart);
  settle(s,restart);
  const alternative=put(s,NARN,s.catalog.get("owner:320")!,"hand");
  command(s,`play:${alternative.id}`,NARN);
  if(s.engine.snapshot().pending?.resume.flow==="target")pick(s,s.other.ambassadorInstanceId!,restart);
  settle(s,restart);
  const play=s.engine.state.eventPlays.find(p=>p.sourceInstanceId===original.id)!;
  expect(play.influencePaid).toBe(1);
  expect(play.effectiveDefinition?.name).toBe("Contact with Vorlons");
  const originalMark=s.engine["markTotal"](owned(s,s.other.ambassadorInstanceId!),"vorlon");
  const humanMark=s.engine["markTotal"](s.host,"vorlon");
  command(s,`play:${s.subjectId}`);
  choosePayment(s,play.id,restart);
  if(s.engine.snapshot().pending?.resume.flow==="target")pick(s,s.hostId,restart);
  settle(s,restart);
  expect(s.seat.appliedInfluence).toBe(4);
  expect(s.other.appliedInfluence).toBe(2);
  expect(s.engine["markTotal"](s.host,"vorlon")).toBe(humanMark+1);
  expect(s.engine["markTotal"](owned(s,s.other.ambassadorInstanceId!),"vorlon")).toBe(originalMark);
  expect(s.engine.state.vorlonInfluence).toBe(vorlonBefore+2);
  expect(s.subject.zone).toBe("discard");
  expect(s.engine.state.eventPlays.find(p=>p.sourceInstanceId===s.subjectId)?.influencePaid).toBe(4);
  return s;
}
export function coincidenceAbsentHistory(restart=false) {
  const s=paymentsCopySetup("owner:240");
  const before=structuredClone({paid:s.seat.appliedInfluence,subject:s.subject});
  expect(chooseAction(s.engine,HUMAN,`play:${s.subjectId}`).ok).toBe(false);
  expect({paid:s.seat.appliedInfluence,subject:s.subject}).toEqual(before);
  if(restart)serviceRestart(s);
  return s;
}
function assertStoredPrivacy(s:ServiceSetup,storedId:string) {
  const stored=owned(s,storedId),view=s.engine.project(NARN);
  expect(view.cards.some(card=>card.viewRef===stored.id||card.viewRef===stored.secretKey)).toBe(false);
  const context=capturePublicState(s.engine,NARN,s.catalog,view),serialized=JSON.stringify(context);
  for(const field of ["premonitionStored","premonitionReplays","copiedApplication","eventDefinitionSnapshot","eventApplicationDraft","eventApplicationActual","eventApplicationStart","characterPayments","paymentReceipts","applicationPayments"])
    expect(serialized.includes(`"${field}":`),field).toBe(false);
}
export function sponsorPremonition(s:ServiceSetup,restart=false,qualified=true,storedDefinition=s.catalog.get("owner:274")!) {
  const caster=put(s,HUMAN,s.make("premonition-caster","character",{psi:8},qualified?["Seeress"]:[]),"innerCircle");
  const stored=put(s,HUMAN,storedDefinition,"hand");
  command(s,`sponsor:${s.subjectId}`);
  for(let n=0;n<35;n++){
    const pending=s.engine.snapshot().pending;
    if(!pending||pending.kind==="action")break;
    if(s.engine.state.continuityRuleChoice?.kind==="premonition-store"){
      expect(pending.visibility).toBe("chooser");
      pick(s,stored.id,restart);continue;
    }
    const id=pending.options.find(o=>o.id===caster.id)?.id??pending.options.find(o=>o.id===HUMAN)?.id??pending.options.find(o=>o.id==="decline")?.id??pending.options[0].id;
    pick(s,id,restart);
  }
  expect(s.subject.zone).toBe("support");
  expect(owned(s,stored.id).faceDown).toBe(true);
  expect(owned(s,stored.id).attachedTo).toBe(s.subjectId);
  expect(owned(s,stored.id).premonitionStored?.sourceGeneration).toBe(s.subject.entryGeneration);
  expect(s.seat.appliedInfluence).toBe(5);
  const owner=s.engine.project(HUMAN).cards.find(card=>card.viewRef===stored.id);
  expect(owner?.definitionId).toBe(storedDefinition.id);
  assertStoredPrivacy(s,stored.id);
  return stored;
}
interface SavedPremonitionBoundary {
  pending:{decisionId:string}|null;
  resumeStack:Array<{type:string;actor:string;substantive:boolean}>;
  actionOpportunitySeat:string|null;
  cursor:number;
}
function assertOriginalNarnActionQueued(s:ServiceSetup,saved:SavedPremonitionBoundary) {
  expect(s.engine.state.initiative).toEqual([HUMAN,NARN]);
  expect(saved.pending).toBeNull();
  expect(saved.resumeStack).toEqual([{type:"after-action",actor:NARN,substantive:true}]);
  expect(saved.cursor).toBe(s.engine.state.initiative.indexOf(NARN));
  expect(saved.actionOpportunitySeat).toBe(NARN);
}
function assertOriginalNarnActionResumedOnce(s:ServiceSetup,saved:SavedPremonitionBoundary) {
  expect(s.engine.state.resumeStack).toEqual([]);
  expect(s.engine.state.cursor).toBe((saved.cursor+1)%s.engine.state.initiative.length);
  expect(s.engine.state.actionOpportunitySeat).toBe(HUMAN);
  expect(s.engine.snapshot().pending).toMatchObject({kind:"action",chooserSeat:HUMAN,resume:{flow:"action"}});
}
export function nativePremonitionContact(restart=false,replay=true,setup?:ServiceSetup) {
  const s=setup??paymentsCopySetup("owner:1128"),stored=sponsorPremonition(s,restart);
  const before=s.engine.state.vorlonInfluence;
  const original=playContact(s,NARN,s.other.ambassadorInstanceId!,restart);
  const offer=`${s.subjectId}|premonition`;
  choosePayment(s,offer,restart);
  const saved=structuredClone(s.engine.snapshot().pending!.resume.saved) as SavedPremonitionBoundary;
  assertOriginalNarnActionQueued(s,saved);
  expect(s.subject.zone).toBe("discard");
  expect(owned(s,original.id).zone).toBe("discard");
  expect(s.other.appliedInfluence).toBe(1);
  expect(s.engine.state.vorlonInfluence).toBe(before);
  expect(s.engine["markTotal"](owned(s,s.other.ambassadorInstanceId!),"vorlon")).toBe(0);
  assertStoredPrivacy(s,stored.id);
  expect(s.engine.project(NARN).pending?.decision).toBeNull();
  choosePayment(s,replay?"play":"discard",restart);
  if(replay&&s.engine.snapshot().pending?.resume.flow==="target"){
    assertStoredPrivacy(s,stored.id);
    pick(s,s.hostId,restart);
  }
  settle(s,restart);
  expect(s.seat.appliedInfluence).toBe(5);
  expect(s.engine.state.vorlonInfluence).toBe(before+(replay?1:0));
  expect(s.engine["markTotal"](s.host,"vorlon")).toBe(replay?1:0);
  expect(owned(s,stored.id).zone).toBe("discard");
  expect(s.engine.state.premonitionReplays??[]).toEqual([]);
  expect(s.engine.state.eventPlays.some(p=>p.sourceInstanceId===original.id)).toBe(false);
  if(replay)expect(s.engine.state.eventPlays.find(p=>p.sourceInstanceId===stored.id)?.influencePaid).toBe(0);
  assertOriginalNarnActionResumedOnce(s,saved);
  return s;
}
export function premonitionSponsorRestrictions(restart=false) {
  const s=paymentsCopySetup("owner:1128");
  put(s,HUMAN,s.catalog.get("owner:274")!,"hand");
  const before=structuredClone({subject:s.subject,host:s.host,paid:s.seat.appliedInfluence});
  expect(chooseAction(s.engine,HUMAN,`sponsor:${s.subjectId}`).ok).toBe(false);
  expect({subject:s.subject,host:s.host,paid:s.seat.appliedInfluence}).toEqual(before);
  if(restart)serviceRestart(s);
  return s;
}

export function corporationRefusal(restart=false) {
  const s=paymentsCopySetup("owner:707");
  action(s,`sponsor:${s.subjectId}`);settle(s,restart,s.hostId);
  gainThree(s,NARN);
  s.seat.appliedInfluence=s.seat.influenceRating;
  const before={own:s.seat.appliedInfluence,foreign:s.other.appliedInfluence,rating:s.other.influenceRating};
  const event=trivial(s,HUMAN,s.other.ambassadorInstanceId!,restart);
  choosePayment(s,JSON.stringify([NARN,9]),restart);
  choosePayment(s,"decline",restart);
  expect(s.engine.snapshot().pending?.resume.flow).toBe("corporation-refusal");
  choosePayment(s,"abandon",restart);
  expect(owned(s,event.id).zone).toBe("hand");
  expect(s.seat.appliedInfluence).toBe(before.own);
  expect(s.other.appliedInfluence).toBe(before.foreign);
  expect(s.other.influenceRating).toBe(before.rating);
  expect(s.engine.state.corporateDebts??[]).toHaveLength(0);
  expect(s.engine.snapshot().pending?.kind).toBe("action");
  return s;
}

export function coincidenceForcedEffect(restart=false) {
  const s=paymentsCopySetup("owner:240");
  s.other.unrest=2;s.seat.unrest=2;
  const original=put(s,NARN,s.catalog.get("owner:766")!,"hand");
  command(s,`play:${original.id}`,NARN);
  if(s.engine.snapshot().pending?.resume.flow==="target")pick(s,s.other.ambassadorInstanceId!,restart);
  settle(s,restart);
  const play=s.engine.state.eventPlays.find(p=>p.sourceInstanceId===original.id)!;
  expect(s.other.appliedInfluence).toBe(5);
  expect(play.influencePaid).toBe(1);
  expect(play.applicationContext?.amount).toBe(1);
  command(s,`play:${s.subjectId}`);
  if(s.engine.snapshot().pending?.resume.flow==="final-event-copy")pick(s,play.id,restart);
  if(s.engine.snapshot().pending?.resume.flow==="target")pick(s,s.hostId,restart);
  settle(s,restart);
  expect(s.seat.appliedInfluence).toBe(8);
  expect(s.engine.state.eventPlays.find(p=>p.sourceInstanceId===s.subjectId)?.influencePaid).toBe(4);
  expect(s.engine.state.operations.filter(o=>o.kind==="forcedApplication").map(o=>o.amount)).toEqual([4,4]);
  return s;
}

export function coincidenceDonorReversal(restart=false) {
  const s=paymentsCopySetup("owner:240"),third="copy-reversal-third";
  const faction={...structuredClone(s.other),seatId:third,factionId:third,displayName:"Third faction",ambassadorInstanceId:null as string|null};
  s.engine.state.factions.push(faction);s.engine.state.initiative.push(third);
  s.engine.state.preferences[third]={autoDeclineOptional:false};
  s.engine.state.deckOrder[third]=[];s.engine.state.crusadeOrder[third]=[];
  const ambassador=put(s,third,s.make("copy-third-ambassador"),"innerCircle");
  faction.ambassadorInstanceId=ambassador.id;
  const reversalDefinition=[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="event.not-meant-to-be"&&d.coverageByRuleset["published-original-v1"]==="enabled"&&d.printingIds.includes("owner:1016"))!;
  expect(reversalDefinition).toBeDefined();
  const reversal=put(s,third,reversalDefinition,"hand");
  const global=s.engine.state.vorlonInfluence;
  const original=playContact(s,NARN,s.other.ambassadorInstanceId!,restart);settle(s,restart);
  const play=s.engine.state.eventPlays.find(p=>p.sourceInstanceId===original.id)!;
  command(s,`play:${s.subjectId}`);
  if(s.engine.snapshot().pending?.resume.flow==="final-event-copy")pick(s,play.id,restart);
  if(s.engine.snapshot().pending?.resume.flow==="target")pick(s,s.hostId,restart);
  settle(s,restart);
  expect(s.engine["markTotal"](s.host,"vorlon")).toBe(1);
  expect(play.operationIds.some(id=>s.engine.state.operations.some(op=>op.id===id&&op.kind==="markGrant"&&op.targetInstanceId===s.other.ambassadorInstanceId&&op.mark==="vorlon"&&op.amount===1))).toBe(true);
  command(s,`play:${reversal.id}`,third);
  if(s.engine.snapshot().pending?.resume.flow==="target")pick(s,play.id,restart);
  settle(s,restart,play.id);
  expect(s.engine.state.eventPlays.find(p=>p.id===play.id)?.reversed).toBe(true);
  expect(s.engine.state.eventPlays.find(p=>p.sourceInstanceId===s.subjectId)?.reversed).toBe(false);
  expect(s.engine["markTotal"](s.host,"vorlon")).toBe(1);
  expect(s.engine["markTotal"](owned(s,s.other.ambassadorInstanceId!),"vorlon")).toBe(0);
  expect(s.engine.state.vorlonInfluence).toBe(global+1);
  expect(s.subject.zone).toBe("discard");
  return s;
}

export function coincidenceSponsorAction(restart=false) {
  const s=paymentsCopySetup("owner:240");
  const originalBody=put(s,NARN,{...s.make("copy-seductive-original"),printedCost:3,printedRace:"Human"},"hand");
  const copiedBody=put(s,HUMAN,{...s.make("copy-seductive-new"),printedCost:3,printedRace:"Narn"},"hand");
  const original=put(s,NARN,s.catalog.get("owner:1311")!,"hand");
  command(s,`play:${original.id}`,NARN);settle(s,restart,`sponsor:${originalBody.id}`,originalBody.id);
  expect(owned(s,originalBody.id).zone).toBe("support");
  expect(s.other.appliedInfluence).toBe(3);
  const play=s.engine.state.eventPlays.find(p=>p.sourceInstanceId===original.id)!;
  expect(play.influencePaid).toBe(3);
  expect(play.effectiveDefinition?.behaviorRefsByRuleset["published-original-v1"]).toBe("event.seductive-arguments");
  command(s,`play:${s.subjectId}`);
  if(s.engine.snapshot().pending?.resume.flow==="final-event-copy")pick(s,play.id,restart);
  settle(s,restart,`sponsor:${copiedBody.id}`,copiedBody.id);
  expect(owned(s,copiedBody.id).zone).toBe("support");
  expect(owned(s,copiedBody.id).controllerSeat).toBe(HUMAN);
  expect(s.seat.appliedInfluence).toBe(6);
  expect(s.subject.zone).toBe("discard");
  const copied=s.engine.state.eventPlays.find(p=>p.sourceInstanceId===s.subjectId)!;
  expect(copied.influencePaid).toBe(6);
  expect(copied.effectiveDefinition?.id).toBe("owner:240");
  expect(copied.effectiveDefinition?.effectiveTextByRuleset["published-original-v1"]).toContain(s.catalog.get("owner:1311")!.printedText);
  expect(copied.operationIds.some(id=>s.engine.state.operations.find(o=>o.id===id)?.kind==="sponsorAction")).toBe(true);
  return s;
}

export function premonitionNegatedSponsorEffect(restart=false) {
  const s=paymentsCopySetup("owner:1128");
  const stored=sponsorPremonition(s,restart,true,s.catalog.get("owner:1311")!);
  const originalBody=put(s,NARN,{...s.make("prem-seductive-original"),printedCost:3,printedRace:"Human"},"hand");
  const copiedBody=put(s,HUMAN,{...s.make("prem-seductive-copy"),printedCost:3,printedRace:"Narn"},"hand");
  const original=put(s,NARN,s.catalog.get("owner:1311")!,"hand");
  command(s,`play:${original.id}`,NARN);
  if(s.engine.snapshot().pending?.resume.flow==="sponsor-action-target")choosePayment(s,`sponsor:${originalBody.id}`,restart);
  choosePayment(s,`${s.subjectId}|premonition`,restart);
  const pending=s.engine.snapshot().pending!;
  expect(pending.resume.flow).toBe("final-premonition-replay");
  expect(pending.options.map(o=>o.id)).toEqual(["discard"]);
  const result=s.engine.apply(pending.chooserSeat,{matchId:s.engine.state.matchId,commandId:`prem-illegal-sponsor-${s.engine.state.version}`,expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:pending.decisionId,optionIds:["play"]}});
  expect(result.ok).toBe(false);
  expect(owned(s,originalBody.id).zone).toBe("hand");
  expect(owned(s,copiedBody.id).zone).toBe("hand");
  expect(s.other.appliedInfluence).toBe(0);
  expect(s.seat.appliedInfluence).toBe(5);
  expect(s.engine.state.eventPlays.some(p=>p.sourceInstanceId===original.id)).toBe(false);
  choosePayment(s,"discard",restart);
  expect(owned(s,stored.id).zone).toBe("discard");
  expect(s.subject.zone).toBe("discard");
  expect(owned(s,original.id).zone).toBe("discard");
  expect(s.engine.state.eventPlays.some(p=>p.sourceInstanceId===stored.id)).toBe(false);
  return s;
}

export function premonitionPuppeteerCompletion(restart=false) {
  const s=paymentsCopySetup("owner:1128");
  const stored=sponsorPremonition(s,restart,true,s.catalog.get("owner:1171")!);
  s.seat.influenceRating=9;s.other.influenceRating=9;
  s.host.marks.shadow=7;owned(s,s.other.ambassadorInstanceId!).marks.shadow=7;
  const originalTarget=put(s,HUMAN,s.make("prem-puppet-original-target"),"innerCircle");
  const replayTarget=put(s,NARN,s.make("prem-puppet-replay-target"),"innerCircle");
  const original=put(s,NARN,s.catalog.get("owner:1171")!,"hand");
  command(s,`play:${original.id}`,NARN);
  if(s.engine.snapshot().pending?.resume.flow==="target")pick(s,originalTarget.id,restart);
  choosePayment(s,`${s.subjectId}|premonition`,restart);
  const saved=structuredClone(s.engine.snapshot().pending!.resume.saved) as SavedPremonitionBoundary;
  assertOriginalNarnActionQueued(s,saved);
  choosePayment(s,"play",restart);
  if(s.engine.snapshot().pending?.resume.flow==="target")pick(s,replayTarget.id,restart);
  for(let n=0;n<30&&s.engine.snapshot().pending?.resume.flow!=="foreign-character-action";n++){
    const pending=s.engine.snapshot().pending!;
    pick(s,pending.options.find(o=>o.id===replayTarget.id)?.id??pending.options.find(o=>o.id==="decline")?.id??pending.options[0].id,restart);
  }
  expect(s.engine.snapshot().pending?.resume.flow).toBe("foreign-character-action");
  expect(s.engine.state.premonitionReplays).toHaveLength(1);
  expect(s.engine.state.foreignCharacterAction?.sourceId).toBe(stored.id);
  choosePayment(s,`build:${replayTarget.id}`,restart);settle(s,restart);
  expect(s.engine.state.foreignCharacterAction).toBeUndefined();
  expect(s.engine.state.premonitionReplays??[]).toHaveLength(0);
  assertOriginalNarnActionResumedOnce(s,saved);
  expect(s.seat.appliedInfluence).toBe(8);
  expect(s.seat.influenceRating).toBe(10);
  expect(s.other.appliedInfluence).toBe(2);
  expect(owned(s,replayTarget.id)).toMatchObject({controllerSeat:NARN,ownerSeat:NARN,rotated:true});
  expect(owned(s,originalTarget.id).rotated).toBe(false);
  expect(s.engine.state.eventPlays.some(p=>p.sourceInstanceId===original.id)).toBe(false);
  expect(s.engine.state.eventPlays.some(p=>p.sourceInstanceId===stored.id)).toBe(true);
  return s;
}
