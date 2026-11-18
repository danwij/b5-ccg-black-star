import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {serviceSetup,put,action,pick,settle,owned,HUMAN,NARN,serviceRestart,chooseAction,value} from "./ongoing-twenty-fixtures";
import {serviceConflict} from "./finite-services-five-fixtures";
const foreignRefs:Record<string,string>={
  "owner:402":"character.draal-the-caretaker",
  "owner:1171":"event.puppeteer",
  "owner:1188":"enhancement.racial-ties",
  "owner:1438":"enhancement.sworn-to-shadows",
  "owner:1497":"enhancement.the-messiah-effect"
};
export function foreignActionSetup(id:string,peer?:CardDefinition) {
  const s=serviceSetup(id,peer);
  for(const [id,ref] of Object.entries(foreignRefs)) {
    const definition=s.catalog.get(id)!;
    s.catalog.set(id,{...definition,behaviorRefsByRuleset:{"published-original-v1":ref}});
  }
  return s;
}
export function nativeMessiah(restart=false,foreign=false,existing?:ReturnType<typeof foreignActionSetup>) {
  const s=existing??foreignActionSetup("owner:1497");
  expect(s.definition.id).toBe("owner:1497");
  const holder=foreign?s.other:s.seat;
  const hostId=holder.ambassadorInstanceId!;
  owned(s,hostId).marks.destiny=5;
  action(s,`sponsor:${s.subjectId}`);
  settle(s,restart,hostId,s.hostId);
  expect(s.subject.attachedTo).toBe(hostId);
  const actor=holder.seatId;
  const follower=put(s,actor,s.make("messiah-follower"),"support");
  const denied=chooseAction(s.engine,actor,`support:${follower.id}:missing`);
  expect(denied.ok).toBe(false);
  const conflict=serviceConflict(s,"diplomacy");
  const host=owned(s,hostId);
  host.rotated=false;
  expect(s.engine["actionOptions"](actor).some(option=>option.id===`support:${follower.id}:${conflict.id}`)).toBe(false);
  action(s,`support:${hostId}:${conflict.id}`,actor);
  settle(s,restart);
  const second=serviceConflict(s,"diplomacy");
  expect(s.engine["actionOptions"](actor).some(option=>option.id===`support:${follower.id}:${second.id}`)).toBe(false);
  expect(s.engine["actionOptions"](actor).some(option=>option.id===`support:${follower.id}:${conflict.id}`)).toBe(true);
  action(s,`support:${follower.id}:${conflict.id}`,actor);
  settle(s,restart);
  expect(owned(s,follower.id).rotated).toBe(true);
  expect(s.engine.state.conflicts.find(c=>c.id===conflict.id)!.commitments.some(c=>c.instanceId===follower.id)).toBe(true);
  expect(owned(s,follower.id).controllerSeat).toBe(actor);
  s.engine.state.turn++;
  owned(s,follower.id).rotated=false;
  expect(s.engine["actionOptions"](actor).some(option=>option.id===`support:${follower.id}:${conflict.id}`)).toBe(false);
  return s;
}
export function nativeMessiahRemoval(restart=false) {
  const s=foreignActionSetup("owner:1497");
  s.host.marks.destiny=5;
  action(s,`sponsor:${s.subjectId}`);settle(s,restart,s.hostId);
  s.seat.unrest=2;
  s.host.marks={destiny:2,conspiracy:2,doom:20};
  const before=structuredClone(s.host.marks);
  action(s,`messiah-remove:${s.subjectId}:${s.subject.entryGeneration}`);
  for(let index=0;index<4;index++) {
    const pending=s.engine.snapshot().pending;
    expect(pending?.resume.flow).toBe("continuity-rule-choice");
    const mark=index<2?"destiny":"conspiracy";
    expect(pending?.options.some(o=>o.id===mark)).toBe(true);
    expect(pending?.options.some(o=>o.id==="doom")).toBe(false);
    pick(s,mark,restart);
  }
  settle(s,restart);
  expect(s.subject.zone).toBe("discard");
  expect(s.host.marks.destiny??0).toBe(0);
  expect(s.host.marks.conspiracy??0).toBe(0);
  expect(s.host.marks.doom).toBe(before.doom);
  return s;
}
export function messiahEntryRestriction(restart=false) {
  const s=foreignActionSetup("owner:1497");
  s.host.marks={destiny:4,conspiracy:4};
  expect(s.engine["enhancementAttachmentLegal"](s.subject,s.host)).toBe(false);
  s.host.marks.destiny=5;
  expect(s.engine["enhancementAttachmentLegal"](s.subject,s.host)).toBe(true);
  if(restart)serviceRestart(s);
  const supporting=put(s,HUMAN,s.make("not-ambassador"),"support");
  supporting.marks.destiny=5;
  expect(s.engine["enhancementAttachmentLegal"](s.subject,supporting)).toBe(false);
  return s;
}

function foreignPrefix(s:ReturnType<typeof foreignActionSetup>,sourceId:string,targetId:string,kind:"draal"|"racial"|"sworn") {
  const source=owned(s,sourceId),target=owned(s,targetId);
  return `foreign-character:${JSON.stringify([source.id,source.entryGeneration,target.id,target.entryGeneration,kind])}`;
}
export function nativePuppeteer(restart=false,existing?:ReturnType<typeof foreignActionSetup>) {
  const s=existing??foreignActionSetup("owner:1171");
  expect(s.definition.id).toBe("owner:1171");
  s.host.marks.shadow=7;
  s.seat.influenceRating=9;
  const target=put(s,NARN,s.make("puppeteer-foreign-IC"),"innerCircle");
  const originalOther=s.other.influenceRating,paid=s.seat.appliedInfluence;
  action(s,`play:${s.subjectId}`);
  for(let index=0;index<30&&s.engine.snapshot().pending?.resume.flow!=="foreign-character-action";index++) {
    const pending=s.engine.snapshot().pending!;
    pick(s,pending.options.some(option=>option.id===target.id)?target.id:pending.options[0].id,restart);
  }
  // settle stops only at ordinary action windows; select the source's actual native build explicitly.
  const pending=s.engine.snapshot().pending;
  expect(pending?.resume.flow).toBe("foreign-character-action");
  expect(pending?.options.some(option=>option.id===`build:${target.id}`)).toBe(true);
  pick(s,`build:${target.id}`,restart);settle(s,restart);
  expect(s.seat.appliedInfluence-paid).toBe(5); // Printed target price 2 plus ordinary build 3.
  expect(s.seat.influenceRating).toBe(10);
  expect(s.other.influenceRating).toBe(originalOther);
  expect(owned(s,target.id).rotated).toBe(true);
  expect(owned(s,target.id).controllerSeat).toBe(NARN);
  expect(owned(s,target.id).ownerSeat).toBe(NARN);
  expect(s.engine.state.operations.some(operation=>operation.kind==="buildInfluence"&&!operation.reversible)).toBe(true);
  expect(s.engine.state.foreignCharacterAction).toBeUndefined();
  return s;
}
export function puppetIllegalAndLifetime(restart=false) {
  const s=foreignActionSetup("owner:1171");
  const target=put(s,NARN,s.make("puppet-lifetime-IC"),"innerCircle");
  s.host.marks.shadow=6;
  expect(s.engine["ordinaryEventTargets"](HUMAN,s.subject).some(card=>card.id===target.id)).toBe(true);
  expect(chooseAction(s.engine,HUMAN,`play:${s.subjectId}`).ok).toBe(false);
  s.host.marks.shadow=7;
  owned(s,target.id).rotated=true;
  expect(s.engine["ordinaryEventTargets"](HUMAN,s.subject).some(card=>card.id===target.id)).toBe(false);
  owned(s,target.id).rotated=false;
  const ambassador=owned(s,s.other.ambassadorInstanceId!);
  expect(s.engine["ordinaryEventTargets"](HUMAN,s.subject).some(card=>card.id===ambassador.id)).toBe(false);
  s.seat.influenceRating=9;
  action(s,`play:${s.subjectId}`);
  if(s.engine.snapshot().pending?.resume.flow==="target")pick(s,target.id,restart);
  expect(s.engine.snapshot().pending?.resume.flow).toBe("foreign-character-action");
  s.engine["removeInstance"](owned(s,target.id),"discard");
  const before=JSON.parse(JSON.stringify(s.engine.snapshot()));
  const pending=s.engine.snapshot().pending!;
  if(restart)serviceRestart(s);
  const result=s.engine.apply(pending.chooserSeat,{matchId:s.engine.state.matchId,commandId:"stale-puppet",expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:pending.decisionId,optionIds:[`build:${target.id}`]}});
  expect(result.ok).toBe(false);
  expect(JSON.parse(JSON.stringify(s.engine.snapshot()))).toEqual({...before,receipts:{...before.receipts,"stale-puppet":result}});
  return s;
}
export function nativeRacialTies(restart=false,existing?:ReturnType<typeof foreignActionSetup>) {
  const s=existing??foreignActionSetup("owner:1188");
  expect(s.definition.id).toBe("owner:1188");
  s.seat.race=s.other.race;
  const targetDefinition={...s.make("racial-foreign-host"),printedRace:s.other.race};
  const target=put(s,NARN,targetDefinition,"support");
  target.normalDamage=1;
  action(s,`sponsor:${s.subjectId}`);settle(s,restart,target.id,s.hostId);
  expect(s.subject.attachedTo).toBe(target.id);
  serviceConflict(s,"diplomacy"); // More than one legal native action keeps the real choice open.
  const paid=s.seat.appliedInfluence,otherPaid=s.other.appliedInfluence;
  action(s,foreignPrefix(s,s.subjectId,target.id,"racial"));
  expect(s.engine.snapshot().pending?.resume.flow).toBe("foreign-character-action");
  pick(s,`heal:${target.id}`,restart);settle(s,restart);
  expect(s.seat.appliedInfluence-paid).toBe(5);
  expect(s.other.appliedInfluence).toBe(otherPaid);
  expect(owned(s,target.id).normalDamage).toBe(0);
  expect(owned(s,target.id).rotated).toBe(true);
  expect(owned(s,target.id).controllerSeat).toBe(NARN);
  expect(s.engine.state.foreignCharacterAction).toBeUndefined();
  return s;
}
export function racialIllegal(restart=false) {
  const s=foreignActionSetup("owner:1188");
  const target=put(s,NARN,{...s.make("racial-wrong-loyalty"),printedRace:"Human"},"support");
  expect(s.engine["enhancementAttachmentLegal"](s.subject,target)).toBe(false);
  target.loyaltyRace=s.other.race;
  expect(s.engine["enhancementAttachmentLegal"](s.subject,target)).toBe(true);
  s.engine["moveZone"](target,"innerCircle");
  expect(s.engine["enhancementAttachmentLegal"](s.subject,target)).toBe(false);
  if(restart)serviceRestart(s);
  return s;
}
export function nativeSworn(restart=false,existing?:ReturnType<typeof foreignActionSetup>) {
  const s=existing??foreignActionSetup("owner:1438");
  expect(s.definition.id).toBe("owner:1438");
  const target=put(s,NARN,s.make("sworn-foreign-IC"),"innerCircle");
  target.marks.shadow=1;s.host.marks.shadow=3;
  const intrigue=s.engine["def"](target).printedAbilities.intrigue??0;
  action(s,`sponsor:${s.subjectId}`);settle(s,restart,target.id,s.hostId);
  expect(s.subject.attachedTo).toBe(target.id);
  expect(s.engine["markTotal"](owned(s,target.id),"shadow")).toBe(2);
  s.seat.influenceRating=9;
  expect(s.engine["foreignCharacterActions"](HUMAN).some(option=>option.id===foreignPrefix(s,s.subjectId,target.id,"sworn"))).toBe(true);
  const paid=s.seat.appliedInfluence,otherRating=s.other.influenceRating;
  action(s,foreignPrefix(s,s.subjectId,target.id,"sworn"));
  pick(s,`build:${target.id}`,restart);settle(s,restart);
  expect(s.seat.appliedInfluence-paid).toBe(3);
  expect(s.seat.influenceRating).toBe(10);
  expect(s.other.influenceRating).toBe(otherRating);
  expect(owned(s,target.id).controllerSeat).toBe(NARN);
  expect(owned(s,target.id).rotated).toBe(true);
  expect(value(s,target.id,"intrigue")).toBe(intrigue+2);
  return s;
}
export function swornThresholdAndAmbassador(restart=false) {
  const s=foreignActionSetup("owner:1438");
  const target=put(s,NARN,s.make("sworn-tie-host"),"support");
  target.marks.shadow=1;
  const ambassador=owned(s,s.other.ambassadorInstanceId!);ambassador.marks.shadow=1;
  expect(s.engine["enhancementAttachmentLegal"](s.subject,ambassador)).toBe(false);
  action(s,`sponsor:${s.subjectId}`);settle(s,restart,target.id,s.hostId);
  serviceConflict(s,"diplomacy");
  s.host.marks.shadow=s.engine["factionMarkTotal"](s.other,"shadow");
  expect(s.engine["foreignCharacterActions"](HUMAN).some(option=>option.id===foreignPrefix(s,s.subjectId,target.id,"sworn"))).toBe(false);
  s.host.marks.shadow++;
  expect(s.engine["foreignCharacterActions"](HUMAN).some(option=>option.id===foreignPrefix(s,s.subjectId,target.id,"sworn"))).toBe(true);
  s.engine["removeInstance"](s.subject,"discard");
  expect(s.engine["foreignCharacterActions"](HUMAN).some(option=>option.id===foreignPrefix(s,s.subjectId,target.id,"sworn"))).toBe(false);
  return s;
}

export function nativeDraalForceSetup(existing?:ReturnType<typeof foreignActionSetup>) {
  const s=existing??foreignActionSetup("owner:402");
  if(s.subject.zone!=="hand")return s;
  const old=put(s,HUMAN,s.catalog.get("owner:403")!,"innerCircle");
  action(s,`replace:${old.id}:${s.subjectId}`);settle(s,false,"confirm");
  return s;
}
export function nativeDraalForce(restart=false,existing?:ReturnType<typeof foreignActionSetup>) {
  const s=nativeDraalForceSetup(existing);
  const definition=[...s.catalog.values()].find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="character.za-thras")!;
  const target=put(s,NARN,definition,"innerCircle"),conflict=serviceConflict(s,"intrigue");
  const paid=s.seat.appliedInfluence,otherPaid=s.other.appliedInfluence;
  action(s,foreignPrefix(s,s.subjectId,target.id,"draal"));
  expect(s.engine.snapshot().pending?.resume.flow).toBe("foreign-character-action");
  expect(s.engine.snapshot().pending?.options.some(option=>option.id.startsWith("sponsor:"))).toBe(false);
  pick(s,`support:${target.id}:${conflict.id}`,restart);settle(s,restart);
  expect(s.seat.appliedInfluence-paid).toBe(5);
  expect(s.other.appliedInfluence).toBe(otherPaid);
  expect(s.engine.state.conflicts.find(c=>c.id===conflict.id)!.commitments.some(commitment=>commitment.instanceId===target.id&&commitment.seatId===NARN)).toBe(true);
  expect(owned(s,target.id).controllerSeat).toBe(NARN);
  return s;
}
export function nativeDraalFamily(restart=false,existing?:ReturnType<typeof foreignActionSetup>) {
  const s=nativeDraalForceSetup(existing);
  const definition=[...s.catalog.values()].find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="character.za-thras")!;
  const zathras=put(s,NARN,definition,"innerCircle");
  const family=put(s,NARN,s.catalog.get("owner:1484")!,"hand");
  action(s,`sponsor:${family.id}`,NARN);settle(s,restart,zathras.id);
  expect(owned(s,family.id).zone).toBe("support");
  const recover=put(s,NARN,definition,"discard"),paid=s.seat.appliedInfluence,otherPaid=s.other.appliedInfluence;
  action(s,foreignPrefix(s,s.subjectId,family.id,"draal"));
  const pending=s.engine.snapshot().pending;
  if(pending?.resume.flow==="foreign-character-action")pick(s,`activate:${family.id}`,restart);
  settle(s,restart);
  expect(s.seat.appliedInfluence-paid).toBe(5);
  expect(s.other.appliedInfluence).toBe(otherPaid);
  expect(owned(s,recover.id).zone).toBe("hand");
  expect(owned(s,recover.id).ownerSeat).toBe(NARN);
  expect(owned(s,family.id).controllerSeat).toBe(NARN);
  expect(JSON.stringify(s.engine.project(HUMAN))).not.toContain(recover.id);
  return s;
}
export function draalHiddenHandInvariance(restart=false) {
  const s=nativeDraalForceSetup();
  const definition=[...s.catalog.values()].find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="character.za-thras")!;
  const target=put(s,NARN,definition,"innerCircle");
  serviceConflict(s,"intrigue");
  const hidden=put(s,NARN,s.catalog.get("owner:1")!,"hand"),before=s.engine.snapshot();
  action(s,foreignPrefix(s,s.subjectId,target.id,"draal"));
  const options=structuredClone(s.engine.snapshot().pending!.options),projection=s.engine.project(HUMAN);
  expect(options.some(option=>option.id.startsWith("sponsor:"))).toBe(false);
  expect(JSON.stringify(options)).not.toContain(hidden.id);
  s.engine.restore(before);
  owned(s,hidden.id).definitionId="owner:1021";
  if(restart)serviceRestart(s);
  action(s,foreignPrefix(s,s.subjectId,target.id,"draal"));
  expect(s.engine.snapshot().pending!.options).toEqual(options);
  expect(s.engine.project(HUMAN)).toEqual(projection);
  return s;
}

export function nativeDraalOwnerPayment(restart=false) {
  const s=nativeDraalForceSetup();
  const definition=[...s.catalog.values()].find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="character.zathras-who-was")!;
  const target=put(s,NARN,definition,"innerCircle"),paid=s.seat.appliedInfluence,otherPaid=s.other.appliedInfluence;
  action(s,foreignPrefix(s,s.subjectId,target.id,"draal"));
  const pending=s.engine.snapshot().pending;
  if(pending?.resume.flow==="foreign-character-action")pick(s,`activate:${target.id}`,restart);
  settle(s,restart,`seat:${HUMAN}`);
  expect(s.seat.appliedInfluence-paid).toBe(5);
  expect(s.other.appliedInfluence-otherPaid).toBe(3);
  expect(owned(s,target.id).rotated).toBe(true);
  expect(owned(s,target.id).controllerSeat).toBe(NARN);
  expect(s.engine.state.sourceActions?.some(action=>action.sourceId===target.id&&action.generation===owned(s,target.id).entryGeneration)).toBe(true);
  return s;
}

export function draalFactionPermissionNotCharacterAction(restart=false) {
  const s=nativeDraalForceSetup();
  const chip=put(s,HUMAN,s.catalog.get("owner:295")!,"hand");
  action(s,`sponsor:${chip.id}`);
  for(let count=0;count<40&&s.engine.snapshot().pending?.kind!=="action";count++) {
    const pending=s.engine.snapshot().pending;
    if(!pending)break;
    const preferred=pending.resume.flow==="attach-enhancement"?s.subjectId:s.hostId;
    pick(s,pending.options.some(option=>option.id===preferred)?preferred:pending.options[0].id,restart);
  }
  expect(owned(s,chip.id).attachedTo).toBe(s.subjectId);
  const target=put(s,NARN,s.catalog.get("owner:1726")!,"innerCircle"),conflict=serviceConflict(s,"intrigue");
  s.seat.influenceRating=5;s.seat.appliedInfluence=2;
  const option=foreignPrefix(s,s.subjectId,target.id,"draal");
  expect(s.engine["foreignCharacterActions"](HUMAN).some(candidate=>candidate.id===option)).toBe(false);
  expect(chooseAction(s.engine,HUMAN,option).ok).toBe(false);
  expect(owned(s,chip.id).zone).toBe("support");
  s.seat.appliedInfluence=0;
  action(s,option);
  if(s.engine.snapshot().pending?.resume.flow==="foreign-character-action")pick(s,`support:${target.id}:${conflict.id}`,restart);
  settle(s,restart);
  expect(s.seat.appliedInfluence).toBe(5);
  expect(owned(s,chip.id).zone).toBe("support");
  expect(s.engine.state.nativeCharacterActions?.some(action=>action.id===s.subjectId)).not.toBe(true);
  expect(s.engine["messiahTargetAction"](s.subject)).toBeUndefined();
  expect(s.engine.state.nativeCharacterActions?.some(action=>action.id===target.id&&action.kind==="participate")).toBe(true);
  expect(s.engine.state.paymentReceipts?.filter(payment=>payment.actor===HUMAN).at(-1)?.characterId).toBeUndefined();
  return s;
}
