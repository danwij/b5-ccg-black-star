import {endActionRound,nextActionRound} from "./final-temporal-fixtures";
import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {foreignActionSetup,nativeMessiah,nativePuppeteer,nativeRacialTies,nativeSworn,nativeDraalForce,nativeDraalForceSetup,nativeDraalFamily} from "./final-foreign-actions-fixtures";
import {put,action,pick,settle,owned,HUMAN,NARN,serviceRestart,value} from "./ongoing-twenty-fixtures";
import {serviceConflict} from "./finite-services-five-fixtures";
export const finalForeignActionIds:readonly string[]=["owner:402","owner:1171","owner:1188","owner:1438","owner:1497"];
export function runFinalForeignAction(s:ReturnType<typeof foreignActionSetup>,restart=false) {
  if(s.definition.id==="owner:402")return nativeDraalForce(restart,s);
  if(s.definition.id==="owner:1171")return nativePuppeteer(restart,s);
  if(s.definition.id==="owner:1188")return nativeRacialTies(restart,s);
  if(s.definition.id==="owner:1438")return nativeSworn(restart,s);
  if(s.definition.id==="owner:1497")return nativeMessiah(restart,false,s);
  throw new Error("Missing final foreign action native subject");
}
export function propertyFinalForeignAction(definition:CardDefinition) {
  const s=foreignActionSetup(definition.id),before=s.engine.snapshot();
  runFinalForeignAction(s);
  const after={state:s.engine.snapshot(),human:s.engine.project(HUMAN),other:s.engine.project(NARN)};
  s.engine.restore(before);
  runFinalForeignAction(s,true);
  expect({state:s.engine.snapshot(),human:s.engine.project(HUMAN),other:s.engine.project(NARN)}).toEqual(after);
  serviceRestart(s);
  expect(s.engine.project(HUMAN)).toEqual(after.human);
  expect(s.engine.project(NARN)).toEqual(after.other);
  return s;
}

function directedOption(s:ReturnType<typeof foreignActionSetup>,sourceId:string,targetId:string,kind:"racial"|"sworn"|"draal") {
  const source=owned(s,sourceId),target=owned(s,targetId);
  return `foreign-character:${JSON.stringify([source.id,source.entryGeneration,target.id,target.entryGeneration,kind])}`;
}
function puppetTarget(s:ReturnType<typeof foreignActionSetup>,targetId:string) {
  action(s,`play:${s.subjectId}`);
  for(let count=0;count<40&&s.engine.snapshot().pending?.resume.flow!=="foreign-character-action";count++) {
    const pending=s.engine.snapshot().pending;
    if(!pending||pending.kind==="action")throw new Error("Puppeteer finished before its native source choice");
    pick(s,pending.options.some(option=>option.id===targetId)?targetId:pending.options[0].id);
  }
  expect(s.engine.snapshot().pending?.resume.flow).toBe("foreign-character-action");
}
function puppetCharacter(s:ReturnType<typeof foreignActionSetup>,peer:CardDefinition) {
  s.host.marks.shadow=7;
  if(peer.id==="owner:1012")s.seat.race=s.other.race="Non-Aligned";
  const target=put(s,NARN,peer,"innerCircle"),paid=s.seat.appliedInfluence,otherPaid=s.other.appliedInfluence;
  expect(peer.printedCost).not.toBeNull();
  const conflict=serviceConflict(s,"intrigue");serviceConflict(s,"intrigue");
  if(peer.id==="owner:1012") {
    const victim=put(s,NARN,{...s.make("foreign-fanatic-victim","character",{intrigue:1}),printedRace:"Non-Aligned"});
    action(s,`support:${victim.id}:${conflict.id}`,NARN);settle(s);
    puppetTarget(s,target.id);pick(s,`attack:${target.id}:${victim.id}:${conflict.id}`);settle(s);
    expect(s.engine.state.attackHistory?.at(-1)?.damage).toBe(4); // Printed Intrigue 2 plus its native +2 versus Non-Aligned.
  } else if(peer.id==="owner:1028") {
    puppetTarget(s,target.id);pick(s,`activate:${target.id}`);
    if(s.engine.snapshot().pending?.resume.flow==="activate-target")pick(s,conflict.id);
    settle(s,false,conflict.id,"0");
    const result=s.engine.state.conflicts.find(c=>c.id===conflict.id)!;
    expect(result.suppliedStrength?.some(entry=>entry.instanceId===target.id&&entry.seatId===HUMAN)).toBe(true);
    expect(result.commitments.some(entry=>entry.instanceId===target.id)).toBe(false);
    expect(owned(s,target.id).readySkips?.some(skip=>skip.turn===s.engine.state.turn+1)).toBe(true);
  } else if(peer.id==="owner:34") {
    puppetTarget(s,target.id);pick(s,`activate:${target.id}`);settle(s);
    expect(s.seat.typedSponsorshipDiscounts?.some(discount=>discount.trait==="Psi Corps"&&discount.amount===2)).toBe(true);
    expect(s.other.typedSponsorshipDiscounts?.some(discount=>discount.trait==="Psi Corps")).not.toBe(true);
  } else if(peer.id==="owner:1582") {
    const teep=put(s,HUMAN,s.make("foreign-underground-teep","character",{psi:1}));
    conflict.targetFactionSeat=null;conflict.targetCardId=teep.id;conflict.targetCardGeneration=teep.entryGeneration;
    puppetTarget(s,target.id);pick(s,`activate:${target.id}`);
    settle(s,false,conflict.id,"oppose");
    expect(s.engine.state.conflicts.find(c=>c.id===conflict.id)!.strengthAdjustments?.some(effect=>effect.sourceInstanceId===target.id&&effect.role==="oppose"&&effect.amount===7)).toBe(true);
    expect(s.engine.state.conflicts.find(c=>c.id===conflict.id)!.commitments.some(entry=>entry.instanceId===target.id)).toBe(false);
  } else {
    expect(peer.id).toBe("owner:1197");
    puppetTarget(s,target.id);pick(s,`support:${target.id}:${conflict.id}`);settle(s);
    expect(s.engine.state.conflicts.find(c=>c.id===conflict.id)!.commitments.some(entry=>entry.instanceId===target.id&&entry.seatId===HUMAN)).toBe(true);
    expect(value(s,target.id,"intrigue")).toBe(peer.printedAbilities.intrigue);
    expect(s.engine["identityAllows"](peer)).toBe(true); // Actual Multiple, including an in-play copy.
  }
  expect(s.seat.appliedInfluence-paid).toBe(peer.printedCost!+(peer.id==="owner:1028"?5:0));
  expect(s.other.appliedInfluence).toBe(otherPaid);
  expect(owned(s,target.id).controllerSeat).toBe(NARN);
  expect(owned(s,target.id).definitionId).toBe(peer.id);
  return s;
}
function racialCharacter(s:ReturnType<typeof foreignActionSetup>,peer:CardDefinition) {
  const target=put(s,NARN,peer,"support");
  if(peer.printedRace==="Neutral") {
    // R1 p20: Neutral is not a race and Neutral characters are not loyal to any race.
    expect(s.engine["enhancementAttachmentLegal"](s.subject,target)).toBe(false);
    return nativeRacialTies(false,s);
  }
  expect(["Human","Non-Aligned"]).toContain(peer.printedRace);
  s.seat.race=s.other.race=peer.printedRace!;
  target.normalDamage=1;
  action(s,`sponsor:${s.subjectId}`);settle(s,false,target.id,s.hostId);
  expect(s.subject.attachedTo).toBe(target.id);
  serviceConflict(s,"intrigue");
  const paid=s.seat.appliedInfluence;
  action(s,directedOption(s,s.subjectId,target.id,"racial"));
  pick(s,`heal:${target.id}`);settle(s);
  expect(s.seat.appliedInfluence-paid).toBe(5);
  expect(owned(s,target.id).normalDamage).toBe(0);
  expect(owned(s,target.id).controllerSeat).toBe(NARN);
  expect(owned(s,target.id).definitionId).toBe(peer.id);
  return s;
}
function swornCharacter(s:ReturnType<typeof foreignActionSetup>,peer:CardDefinition) {
  const target=put(s,NARN,peer,peer.id==="owner:1197"?"support":"innerCircle");
  if(peer.id==="owner:1197") {
    // R1 glossary: a faction with a Ranger cannot gain any Shadow Marks.
    expect(s.engine["markGainAllowed"](target,"shadow")).toBe(false);
    expect(s.engine["enhancementAttachmentLegal"](s.subject,target)).toBe(false);
    const paid=s.seat.appliedInfluence;
    expect(s.engine["canSponsor"](s.seat,s.subject)).toBe(false);
    expect(s.seat.appliedInfluence).toBe(paid);
    const conflict=serviceConflict(s,"intrigue");
    const attacker=put(s,HUMAN,s.make("sworn-ranger-release","character",{intrigue:30}));
    action(s,`support:${target.id}:${conflict.id}`,NARN);settle(s);
    action(s,`attack:${attacker.id}:${target.id}:${conflict.id}`);settle(s);
    expect(owned(s,target.id).neutralized).toBe(true);
    // R1 discards a neutralized supporting character at Draw cleanup, not immediately after combat.
    s.seat.influenceRating=9;s.other.influenceRating=9;
    const turn=s.engine.state.turn;
    endActionRound(s);nextActionRound(s,turn);
    expect(owned(s,target.id).zone).toBe("discard");
    return nativeSworn(false,s); // Same-game legal positive after the Ranger actually leaves.
  }
  target.marks.shadow=1;s.host.marks.shadow=3;
  const intrigue=value(s,target.id,"intrigue");
  action(s,`sponsor:${s.subjectId}`);settle(s,false,target.id,s.hostId);
  expect(s.subject.attachedTo).toBe(target.id);
  expect(s.engine["markTotal"](owned(s,target.id),"shadow")).toBe(2);
  expect(value(s,target.id,"intrigue")).toBe(intrigue+2);
  s.seat.influenceRating=9;
  const paid=s.seat.appliedInfluence,otherRating=s.other.influenceRating;
  action(s,directedOption(s,s.subjectId,target.id,"sworn"));
  pick(s,`build:${target.id}`);settle(s);
  expect(s.seat.influenceRating).toBe(10);
  expect(s.seat.appliedInfluence-paid).toBe(3);
  expect(s.other.influenceRating).toBe(otherRating);
  expect(owned(s,target.id).controllerSeat).toBe(NARN);
  expect(owned(s,target.id).definitionId).toBe(peer.id);
  return s;
}
function messiahCharacter(s:ReturnType<typeof foreignActionSetup>,peer:CardDefinition) {
  const follower=put(s,HUMAN,peer,"support"),intrigue=value(s,follower.id,"intrigue");
  s.host.marks.destiny=5;
  action(s,`sponsor:${s.subjectId}`);settle(s,false,s.hostId);
  const first=serviceConflict(s,"intrigue"),second=serviceConflict(s,"intrigue");
  expect(s.engine["actionOptions"](HUMAN).some(option=>option.id===`support:${follower.id}:${first.id}`)).toBe(false);
  s.host.rotated=false;
  action(s,`support:${s.hostId}:${first.id}`);settle(s);
  expect(s.engine["actionOptions"](HUMAN).some(option=>option.id===`support:${follower.id}:${second.id}`)).toBe(false);
  if(["owner:1028","owner:1582","owner:34"].includes(peer.id))
    expect(s.engine["actionOptions"](HUMAN).some(option=>option.id===`activate:${follower.id}`)).toBe(false);
  action(s,`support:${follower.id}:${first.id}`);settle(s);
  expect(s.engine.state.conflicts.find(c=>c.id===first.id)!.commitments.some(entry=>entry.instanceId===follower.id)).toBe(true);
  expect(value(s,follower.id,"intrigue")).toBe(intrigue);
  expect(owned(s,follower.id).definitionId).toBe(peer.id);
  return s;
}
function draalConflictPeer(s:ReturnType<typeof foreignActionSetup>,peer:CardDefinition) {
  nativeDraalForceSetup(s);
  if(peer.id==="owner:1006") {
    const hidden=put(s,NARN,s.make("draal-peer-hidden","contingency"));
    hidden.faceDown=true;hidden.attachedTo=s.other.ambassadorInstanceId;
  }
  if(peer.id==="owner:110")put(s,NARN,s.make("draal-pawns-target","character",{intrigue:4}));
  if(peer.id==="owner:1537")put(s,HUMAN,s.catalog.get("fixture.conflict.diplomacy")!,"discard");
  if(peer.id==="owner:317") {
    s.host.marks.destiny=5;
    put(s,NARN,[...s.catalog.values()].find(card=>card.name==="Kosh Naranek")!);
  }
  const actual=put(s,HUMAN,peer,"hand"),babylon=put(s,NARN,s.catalog.get("owner:113")!,"hand");
  s.engine.state.pending=null;s.engine.state.phase="conflict";s.engine.state.substep="declare";
  s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);
  s.engine.state.factions.forEach(f=>f.conflictDeclared=false);
  s.engine["promptConflict"]();
  for(let count=0;count<100&&String(s.engine.state.phase)!=="action";count++) {
    const pending=s.engine.snapshot().pending;
    if(!pending)throw new Error("Missing native dual declaration choice");
    const id=[`declare:${actual.id}`,`declare:${babylon.id}`,`seat:${NARN}`,NARN,"decline","pass"]
      .find(id=>pending.options.some(option=>option.id===id))??pending.options[0].id;
    pick(s,id);
  }
  expect(s.engine.state.phase).toBe("action");
  const conflict=s.engine.state.conflicts.find(c=>c.cardInstanceId===actual.id)!;
  const positive=s.engine.state.conflicts.find(c=>c.cardInstanceId===babylon.id)!;
  expect(conflict.status).toBe("initiated");expect(positive.status).toBe("initiated");
  const eligible=/Babylon 4 Conflict[.]/i.test(peer.printedText);
  expect(s.engine["conflictIsBabylon4"](conflict)).toBe(eligible);
  const selected=eligible?conflict:positive,before=s.engine["conflictStrength"](selected).support;
  action(s,`activate:${s.subjectId}`);
  if(!eligible)expect(s.engine.snapshot().pending?.options.some(option=>option.id===conflict.id)).toBe(false);
  if(s.engine.snapshot().pending?.options.some(option=>option.id===selected.id))pick(s,selected.id);
  expect(s.engine.snapshot().pending?.resume.flow).toBe("activated-conflict-strength");
  pick(s,`support:${selected.initiatorSeat}:5`);settle(s);
  expect(s.engine["conflictStrength"](s.engine.state.conflicts.find(c=>c.id===selected.id)! ).support-before).toBe(5);
  expect(s.engine.state.conflicts.find(c=>c.id===selected.id)!.commitments.some(entry=>entry.instanceId===s.subjectId)).toBe(false);
  expect(s.subject.rotated).toBe(true);
  expect(owned(s,actual.id).definitionId).toBe(peer.id);
  return s;
}

export function probeFinalForeignAction(definition:CardDefinition,peer?:CardDefinition) {
  const s=foreignActionSetup(definition.id,peer);
  if(!peer)return runFinalForeignAction(s);
  if(definition.id==="owner:402"&&peer.primaryType==="conflict")return draalConflictPeer(s,peer);
  if(definition.id==="owner:402"&&peer.primaryType==="group") {
    nativeDraalForceSetup(s);
    const target=put(s,NARN,peer);
    expect(s.engine["draalTarget"](target)).toBe(false);
    expect(s.engine["foreignCharacterActions"](HUMAN).some(option=>option.id===directedOption(s,s.subjectId,target.id,"draal"))).toBe(false);
    return nativeDraalFamily(false,s);
  }
  if(peer.primaryType!=="character")throw new Error(`Missing source-backed final foreign action counterpart recipe ${peer.id}`);
  if(definition.id==="owner:1171")return puppetCharacter(s,peer);
  if(definition.id==="owner:1188")return racialCharacter(s,peer);
  if(definition.id==="owner:1438")return swornCharacter(s,peer);
  if(definition.id==="owner:1497")return messiahCharacter(s,peer);
  if(definition.id==="owner:402") {
    nativeDraalForceSetup(s);
    const target=put(s,NARN,peer,"innerCircle");
    expect(s.engine["draalTarget"](target)).toBe(false);
    expect(s.engine["foreignCharacterActions"](HUMAN).some(option=>option.id===directedOption(s,s.subjectId,target.id,"draal"))).toBe(false);
    return nativeDraalForce(false,s);
  }
  throw new Error("Missing final foreign action subject");
}
