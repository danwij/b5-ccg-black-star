import {expect} from "vitest";
import {Engine} from "../../engine-kernel/src/engine";
import {currentAbility, effectivePrintedAbility, cardTextBlanked} from "../../engine-kernel/src/stats";
import {effectiveCardDefinition} from "../../engine-kernel/src/copied-definition";
import type {CardDefinition} from "@b5/rules-api";
import {getBehavior} from "@b5/card-behaviors";
import {serviceSetup, put, owned, HUMAN, NARN, chooseAction, serviceChoice, serviceRestart, declare} from "./ongoing-twenty-fixtures";
import {serviceConflict} from "./finite-services-five-fixtures";
import {startLeagueAction, LEAGUE} from "./helpers";

export const copyEntryRefs: Record<string,string> = {
  "owner:226":"enhancement.changeling-net", "owner:414":"fleet.drone-fleet",
  "owner:1250":"conflict.reverse-engineering", "owner:1340":"enhancement.shadow-of-a-shadow",
  "owner:1675":"conflict.we-think-alike", "owner:953":"enhancement.mutual-defense",
};

export function copyEntrySetup(id: string, peer?: CardDefinition, threeSeats=false) {
  const s=serviceSetup(id,peer);
  for(const [key,ref] of Object.entries(copyEntryRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
  if(threeSeats){
    const initial=structuredClone(s.subject), league=startLeagueAction(), snapshot=league.snapshot();
    snapshot.instances[s.subjectId]=initial;
    s.engine=new Engine(snapshot.matchId,snapshot.manifest,[],1,{catalog:s.catalog},snapshot);
  }
  for(const seat of s.engine.state.factions){seat.influenceRating=90;seat.appliedInfluence=0;s.engine.state.preferences[seat.seatId]={autoDeclineOptional:false};}
  s.engine.state.phase="action";s.engine.state.pending=null;
  s.host.rotated=false;
  return s;
}
export type CopyEntrySetup=ReturnType<typeof copyEntrySetup>;

export function copyEntryAct(s: CopyEntrySetup, id: string, actor=HUMAN) {
  s.engine.state.actionOpportunitySeat=actor;
  expect(s.engine["actionOptions"](actor,false).some(option=>option.id===id),`Missing native copy/entry action ${id}`).toBe(true);
  const result=chooseAction(s.engine,actor,id);
  expect(result.ok,JSON.stringify({id,result})).toBe(true);
}
export function copyEntrySettle(s: CopyEntrySetup, restart=false, ...preferred:string[]) {
  for(let n=0;n<100;n++){
    const p=s.engine.state.pending;
    if(!p || ["action","aftermath","conflict","declare","draw","discard"].includes(p.kind))return;
    const option=preferred.find(id=>p.options.some(choice=>choice.id===id)) ?? p.options.find(choice=>choice.id==="decline"||choice.id==="done")?.id ?? p.options[0]?.id;
    if(!option)throw Error(`Empty copy/entry continuation ${p.resume.flow}`);
    expect(serviceChoice(s,option,restart).ok).toBe(true);
  }
  throw Error("Copy/entry continuation did not settle");
}
export function copyEntrySponsor(s: CopyEntrySetup, restart=false, ...preferred:string[]) {
  const before=s.seat.appliedInfluence;
  copyEntryAct(s,`sponsor:${s.subjectId}`);
  copyEntrySettle(s,restart,...preferred,s.hostId,HUMAN);
  expect(s.subject.zone).toBe("support");
  expect(s.seat.appliedInfluence-before).toBe(s.definition.printedCost);
  s.host.rotated=false;
}

export function runShadowEntry(s=copyEntrySetup("owner:1340"), restart=false) {
  expect(s.definition.id).toBe("owner:1340");
  s.seat.drakh=true;
  s.catalog.set(s.host.definitionId,{...s.catalog.get(s.host.definitionId)!,printedRace:"Drakh"});
  copyEntrySponsor(s,restart);
  s.subject.chaos=20;
  const incoming=put(s,HUMAN,{...s.make("shadow-permission-witness","character",{intrigue:4},[],"fixture.character.shadow-war-sponsor"),printedCost:2},"hand");
  const before=s.seat.appliedInfluence;
  copyEntryAct(s,`sponsor:${incoming.id}`);copyEntrySettle(s,restart,s.hostId);
  expect(owned(s,incoming.id).zone).toBe("support");
  expect(s.seat.appliedInfluence-before).toBe(2);
  expect(s.subject.chaos).toBe(10);
  expect(s.engine.state.shadowOfShadowHistory).toContainEqual({actor:HUMAN,sourceId:s.subjectId,cardId:incoming.id});
  expect(s.engine.state.shadowWar).toBe(false);
  // An insufficient Chaos source must not waive any entry requirement or spend influence.
  s.host.rotated=false;s.subject.chaos=9;
  const denied=put(s,HUMAN,{...s.make("shadow-insufficient","character",{intrigue:4},[],"fixture.character.shadow-war-sponsor"),printedCost:2},"hand");
  const snapshot=s.engine.snapshot();
  expect(chooseAction(s.engine,HUMAN,`sponsor:${denied.id}`).ok).toBe(false);
  expect(s.seat.appliedInfluence).toBe(snapshot.factions.find(f=>f.seatId===HUMAN)!.appliedInfluence);
  expect(owned(s,denied.id).zone).toBe("hand");expect(s.subject.chaos).toBe(9);
  s.subject.chaos=20;s.host.rotated=false;
  const historyOnly=put(s,HUMAN,s.catalog.get("owner:708")!,"hand");
  s.engine.state.everEnteredNames.push("The White Star");
  expect(chooseAction(s.engine,HUMAN,`sponsor:${historyOnly.id}`).ok).toBe(false);
  expect(s.subject.chaos).toBe(20);expect(Boolean(s.engine.state.shadowWarHasBegun)).toBe(false);
  serviceRestart(s);expect(s.engine.state.shadowWar).toBe(false);
  return s;
}

export function runShadowConflict(restart=false, cardId="owner:538") {
  const s=copyEntrySetup("owner:1340");s.seat.drakh=true;
  s.catalog.set(s.host.definitionId,{...s.catalog.get(s.host.definitionId)!,printedRace:"Drakh"});
  copyEntrySponsor(s,restart);s.subject.chaos=20;
  const card=put(s,HUMAN,s.catalog.get(cardId)!,"hand");
  put(s,NARN,s.make("shadow-conflict-location","location",{military:2}));
  if(cardId==="owner:1328")s.host.marks.shadow=1;
  if(cardId==="owner:1636")s.host.marks.vorlon=1;
  const paid=s.seat.appliedInfluence,c=declare(s,card.id,restart);
  expect(c.status).toBe("initiated");expect(c.cardInstanceId).toBe(card.id);
  expect(s.subject.chaos).toBe(10);expect(s.engine.state.shadowOfShadowHistory).toContainEqual({actor:HUMAN,sourceId:s.subjectId,cardId:card.id});
  expect(s.seat.appliedInfluence-paid).toBe(0);expect(s.engine.state.shadowWar).toBe(false);
  return s;
}

export function runShadowActualFleet(restart=false) {
  const s=copyEntrySetup("owner:1340");s.seat.drakh=true;
  s.catalog.set(s.host.definitionId,{...s.catalog.get(s.host.definitionId)!,printedRace:"Drakh"});
  copyEntrySponsor(s,restart);s.subject.chaos=20;
  const fleet=put(s,HUMAN,s.catalog.get("owner:1335")!,"hand"),paid=s.seat.appliedInfluence;
  expect(chooseAction(s.engine,HUMAN,`sponsor:${fleet.id}`).ok).toBe(false);
  expect(s.subject.chaos).toBe(20);expect(s.seat.appliedInfluence).toBe(paid);
  s.host.marks.shadow=4;s.host.rotated=false;
  copyEntryAct(s,`shadow-entry:${s.subjectId}:${fleet.id}`);copyEntrySettle(s,restart,s.hostId);
  expect(owned(s,fleet.id).zone).toBe("support");expect(s.subject.chaos).toBe(10);
  expect(s.seat.appliedInfluence-paid).toBe(s.catalog.get("owner:1335")!.printedCost);
  expect(s.host.rotated).toBe(true);expect(s.engine.state.shadowWar).toBe(false);
  return s;
}

export function runDroneEntry(s=copyEntrySetup("owner:414"), restart=false, donor?: CardDefinition) {
  expect(s.definition.id).toBe("owner:414");s.seat.drakh=true;
  const definition=donor ?? {...s.make("drone-multiple-donor","fleet",{military:7}),printedCost:6,identityClass:"multiple" as const};
  const target=put(s,HUMAN,definition), before=s.seat.appliedInfluence;
  copyEntryAct(s,`sponsor:${s.subjectId}`);copyEntrySettle(s,restart,target.id,s.hostId);
  expect(s.subject.zone).toBe("support");expect(s.subject.definitionId).toBe("owner:414");
  const copied=effectiveCardDefinition(s.engine.state,s.subject,s.catalog)!;
  expect(copied.name).toBe("Drone Fleet");expect(copied.printedRace).toBe("Drakh");expect(copied.identityKey).toBe(s.definition.identityKey);
  expect(copied.printedCost).toBe(definition.printedCost);
  expect(effectivePrintedAbility(s.subject,s.definition,"military",s.engine.state,s.catalog)).toBe(definition.printedAbilities.military??0);
  expect(s.seat.appliedInfluence-before).toBe(definition.printedCost);
  s.engine["removeInstance"](owned(s,target.id),"discard");
  expect(effectiveCardDefinition(s.engine.state,s.subject,s.catalog)!.printedCost).toBe(definition.printedCost);
  expect(effectivePrintedAbility(s.subject,s.definition,"military",s.engine.state,s.catalog)).toBe(definition.printedAbilities.military??0);
  serviceRestart(s);expect(s.subject.copiedCard?.scope).toBe("drone");
  return s;
}

export function runShadowHistory(restart=false) {
  const s=runShadowEntry(copyEntrySetup("owner:1340"),restart);
  const first=s.engine.state.shadowOfShadowHistory![0],card=owned(s,first.cardId);
  // A legal return boundary preserves each physical id while changing entry generations.
  s.engine["moveZone"](card,"hand");card.entryGeneration++;card.faceDown=true;
  s.engine["moveZone"](s.subject,"hand");s.subject.faceDown=true;s.host.rotated=false;
  copyEntrySponsor(s,restart);s.subject.chaos=20;s.host.rotated=false;
  const paid=s.seat.appliedInfluence;
  expect(chooseAction(s.engine,HUMAN,`shadow-entry:${s.subjectId}:${card.id}`).ok).toBe(false);
  expect(s.subject.chaos).toBe(20);expect(s.seat.appliedInfluence).toBe(paid);
  const second=put(s,HUMAN,s.catalog.get(card.definitionId)!,"hand");
  copyEntryAct(s,`shadow-entry:${s.subjectId}:${second.id}`);copyEntrySettle(s,restart,s.hostId);
  expect(owned(s,second.id).zone).toBe("support");expect(s.subject.chaos).toBe(10);
  expect(s.engine.state.shadowOfShadowHistory).toContainEqual({actor:HUMAN,sourceId:s.subjectId,cardId:second.id});
  expect(JSON.stringify(s.engine.project(NARN))).not.toContain("shadowOfShadowHistory");
  serviceRestart(s);expect(s.engine.state.shadowOfShadowHistory).toHaveLength(2);
  return s;
}

export function runChangeling(s=copyEntrySetup("owner:226"), restart=false, mode:"copy"|"shield"="copy", donor?:CardDefinition, tails=false, beforeAction?:(s:CopyEntrySetup,hostId:string)=>void) {
  expect(s.definition.id).toBe("owner:226");
  const host=put(s,HUMAN,{...s.make("changeling-host","character",{intrigue:8,diplomacy:8},["Corporate"]),identityClass:"limited"});
  const target=put(s,NARN,donor ?? s.catalog.get("owner:417")!);
  const paid=s.seat.appliedInfluence;
  copyEntrySponsor(s,restart,host.id);
  expect(s.subject.attachedTo).toBe(host.id);expect(s.seat.appliedInfluence-paid).toBe(10);
  beforeAction?.(s,host.id);
  s.engine.state.randomState=tails?1000:1;
  const randomCount=s.engine.state.randomLog.length;
  copyEntryAct(s,`copy-net:${s.subjectId}`);copyEntrySettle(s,restart,mode,target.id);
  expect(s.engine.state.randomLog.length-randomCount).toBe(1);
  if(tails){expect(owned(s,host.id).zone).toBe("removed");expect(s.engine.state.characterReactions??[]).toHaveLength(0);return s;}
  expect(s.subject.rotated).toBe(true);expect(owned(s,host.id).zone).toBe("support");
  if(mode==="copy"){
    const definition=effectiveCardDefinition(s.engine.state,owned(s,host.id),s.catalog)!;
    let expected=s.catalog.get(target.definitionId)!.printedText.trim().replace(/^(?:Unique|Limited|Multiple)\.\s*/i,"");
    for(const trait of s.catalog.get(target.definitionId)!.boldTraits)if(expected.startsWith(trait))expected=expected.slice(trait.length).replace(/^[.\s]+/,"");
    expect(definition.printedText).toBe(expected);
    expect(definition.identityClass).toBe("limited");
    expect(definition.boldTraits).toEqual(["Corporate"]);
    expect(definition.printedAbilities).toEqual({intrigue:8,diplomacy:8});
    s.engine["removeInstance"](owned(s,target.id),"discard");expect(effectiveCardDefinition(s.engine.state,owned(s,host.id),s.catalog)!.printedText).toBe(definition.printedText);
  } else {
    const c=serviceConflict(s,"intrigue");c.type="intrigue";
    const attacker=put(s,NARN,s.make("changeling-attacker","character",{intrigue:20}));
    copyEntryAct(s,`oppose:${host.id}:${c.id}`);copyEntrySettle(s,restart);
    copyEntryAct(s,`attack:${attacker.id}:${host.id}:${c.id}`,NARN);copyEntrySettle(s,restart);
    expect(owned(s,host.id).normalDamage).toBe(0);expect(owned(s,host.id).severeDamage).toBe(0);
  }
  serviceRestart(s);expect(s.engine["copyEntryNetCanSustain"](s.subject)).toBe(true);
  return s;
}

export function runMutualDefense(s=copyEntrySetup("owner:953",undefined,true), restart=false, mode:"oppose"|"attack"="oppose", fleetDefinition?:CardDefinition) {
  expect(s.definition.id).toBe("owner:953");
  s.engine.state.isa.exists=true;s.engine.state.isa.members=[HUMAN,NARN];s.engine.state.isa.founderSeat=HUMAN;
  copyEntrySponsor(s,restart);
  const fleet=put(s,NARN,fleetDefinition ?? s.make("mutual-borrowed-fleet","fleet",{military:8}));
  const owner=owned(s,fleet.id).controllerSeat, before=s.seat.appliedInfluence;
  if(mode==="oppose"){
    const c=serviceConflict(s,"military");c.type="military";c.initiatorSeat=NARN;c.targetFactionSeat=HUMAN;
    copyEntryAct(s,`oppose:${fleet.id}:${c.id}`);copyEntrySettle(s,restart);
    const entry=s.engine.state.conflicts.find(conflict=>conflict.id===c.id)!.commitments.find(item=>item.instanceId===fleet.id)!;
    expect(entry.role).toBe("oppose");expect(entry.seatId).toBe(HUMAN);
  } else {
    const victim=put(s,LEAGUE,s.make("mutual-enemy-fleet","fleet",{military:5}));
    const attackValue=currentAbility(s.engine.state,fleet,s.catalog.get(fleet.definitionId)!,"military",s.catalog);
    s.engine["addRelation"]("war",[HUMAN,LEAGUE]);
    expect(s.engine["warEnemySeats"](NARN)).not.toContain(LEAGUE);
    copyEntryAct(s,`attack:${fleet.id}:${victim.id}:outside`);copyEntrySettle(s,restart);
    expect(owned(s,victim.id).neutralized).toBe(true);
    expect(owned(s,victim.id).severeDamage).toBe(attackValue-5);
    expect(s.engine.state.attackHistory?.at(-1)?.damage).toBe(attackValue);
    expect(s.engine.state.attackHistory?.at(-1)?.attackerSeat).toBe(NARN);
  }
  expect(owned(s,fleet.id).controllerSeat).toBe(owner);expect(owned(s,fleet.id).rotated).toBe(true);
  expect(s.seat.appliedInfluence-before).toBe(0);
  s.subject.suppressed=true;
  expect(cardTextBlanked(s.engine.state,s.subject,s.catalog)).toBe(false);
  serviceRestart(s);expect(owned(s,fleet.id).controllerSeat).toBe(NARN);
  return s;
}

export function runChangelingSustain(restart=false, keep=true) {
  const s=copyEntrySetup("owner:226");
  runChangeling(s,restart,"copy",s.catalog.get("owner:1439")!);
  const hostId=s.subject.changelingNet!.hostId;
  s.other.influenceRating=100;
  s.engine.state.phase="ready";s.engine.state.turn++;s.engine.state.readyRounds++;
  s.engine.state.pending=null;s.engine["continueReadySustain"]();
  expect(s.engine.snapshot().pending?.kind).toBe("sustain");
  expect(serviceChoice(s,keep?`sustain:${s.subjectId}`:"sustain:none",restart).ok).toBe(true);
  copyEntrySettle(s,restart,"done","sustain:none");
  if(keep){
    expect(owned(s,hostId).controllerSeat).toBe(NARN);
    expect(s.subject.controllerSeat).toBe(NARN);expect(s.subject.rotated).toBe(true);
  } else {
    expect(owned(s,hostId).controllerSeat).toBe(HUMAN);
    expect(s.subject.rotated).toBe(false);
    expect(effectiveCardDefinition(s.engine.state,owned(s,hostId),s.catalog)!.name).toBe("changeling-host");
  }
  return s;
}

export function runChangelingNamedCost(restart=false, donorId="owner:1285") {
  const s=copyEntrySetup("owner:226");runChangeling(s,restart,"copy",s.catalog.get(donorId)!);
  const hostId=s.subject.changelingNet!.hostId;
  const before=s.seat.appliedInfluence;
  expect(s.engine["actionOptions"](HUMAN,false).some(option=>option.id===`activate:${hostId}`)).toBe(false);
  expect(chooseAction(s.engine,HUMAN,`activate:${hostId}`).ok).toBe(false);
  expect(s.seat.appliedInfluence).toBe(before);
  return s;
}

export function runChangelingHostCancellation(restart=false) {
  const s=copyEntrySetup("owner:226");
  runChangeling(s,restart,"copy",s.catalog.get("owner:1012")!,false,(setup,id)=>{
    // The host pays no rotation for the Net action and can already be rotated.
    setup.engine["rotateCard"](owned(setup,id),HUMAN);
  });
  const hostId=s.subject.changelingNet!.hostId;
  const hostActionId=s.subject.changelingNet!.hostActionId;
  const netActionId=s.subject.changelingNet!.actionId;
  expect(s.engine.state.sourceActions!.find(action=>action.id===hostActionId)!.sourceId).toBe(hostId);
  expect(s.engine.state.sourceActions!.find(action=>action.id===netActionId)!.sourceId).toBe(s.subjectId);
  const interference=[...s.catalog.values()].find(card=>card.name==="Interference")!;
  expect(interference).toBeDefined();
  const event=put(s,NARN,interference,"hand"),before=s.other.appliedInfluence;
  copyEntryAct(s,`play:${event.id}`,NARN);
  copyEntrySettle(s,restart,hostId);
  expect(s.other.appliedInfluence-before).toBe(8);
  expect(s.engine.state.sourceActions!.find(action=>action.id===hostActionId)!.canceled).toBe(true);
  expect(s.engine.state.sourceActions!.find(action=>action.id===netActionId)!.canceled).toBe(false);
  expect(s.subject.rotated).toBe(true);
  expect(effectiveCardDefinition(s.engine.state,owned(s,hostId),s.catalog)!.printedText).toBe(s.catalog.get(owned(s,hostId).definitionId)!.printedText);
  s.subject.rotated=false;
  expect(chooseAction(s.engine,HUMAN,`copy-net:${s.subjectId}`).ok).toBe(false);
  serviceRestart(s);
  expect(s.engine["copyEntryNetCanSustain"](s.subject)).toBe(false);
  return s;
}

export function runChangelingTheo(restart=false) {
  const s=copyEntrySetup("owner:226");
  runChangeling(s,restart,"copy",s.catalog.get("owner:1012")!,false,(setup,id)=>{
    const host=owned(setup,id);
    setup.engine["markNeutralized"](host);
    setup.engine.state.turn++;
    expect(chooseAction(setup.engine,HUMAN,`copy-net:${setup.subjectId}`).ok).toBe(false);
    const theo=put(setup,HUMAN,setup.catalog.get("owner:173")!);
    copyEntryAct(setup,`leaders-theo:${theo.id}:${theo.entryGeneration}:${id}:${host.entryGeneration}`);
    copyEntrySettle(setup,restart);
  });
  const host=owned(s,s.subject.changelingNet!.hostId);
  const action=s.engine.state.sourceActions!.find(record=>record.id===s.subject.changelingNet!.hostActionId)!;
  expect(action.theoNeutralizedAction?.turn).toBe(s.engine.state.turn);
  expect(host.leadersWorldTheo!.used).toBe(true);
  expect(host.neutralized).toBe(true);
  expect(currentAbility(s.engine.state,host,s.catalog.get(host.definitionId)!,"intrigue",s.catalog)).toBe(0);
  s.subject.rotated=false;
  expect(chooseAction(s.engine,HUMAN,`copy-net:${s.subjectId}`).ok).toBe(false);
  serviceRestart(s);
  expect(owned(s,host.id).leadersWorldTheo!.used).toBe(true);
  return s;
}

export function runCopyDeparture(restart=false) {
  const s=runChangeling(copyEntrySetup("owner:226"),restart);
  const hostId=s.subject.changelingNet!.hostId;
  s.engine["removeInstance"](s.subject,"discard");
  expect(effectiveCardDefinition(s.engine.state,owned(s,hostId),s.catalog)!.name).toBe("changeling-host");
  expect(owned(s,hostId).copiedCard).toBeUndefined();
  serviceRestart(s);expect(s.subject.zone).toBe("discard");
  const drone=runDroneEntry(copyEntrySetup("owner:414"),restart);
  drone.engine["removeInstance"](drone.subject,"discard");
  expect(drone.subject.copiedCard).toBeUndefined();
  expect(effectiveCardDefinition(drone.engine.state,drone.subject,drone.catalog)!.printedCost).toBe(0);
  return s;
}

export function runDroneIllegal(restart=false, mode:"undefined"|"Drakh"|"limited"="undefined") {
  const s=copyEntrySetup("owner:414");s.seat.drakh=true;
  for(const fleet of Object.values(s.engine.state.instances))if(fleet.id!==s.subjectId&&["support","innerCircle"].includes(fleet.zone)&&s.catalog.get(fleet.definitionId)?.primaryType==="fleet")s.engine["moveZone"](fleet,"discard");
  const definition={...s.make("drone-invalid-source","fleet",{military:7}),printedCost:mode==="undefined"?null:6,printedRace:mode==="Drakh"?"Drakh":"Human",identityClass:"limited" as const};
  put(s,HUMAN,definition);
  if(mode==="limited"){
    const existing=put(s,HUMAN,s.catalog.get("owner:414")!);
    existing.copiedCard={generation:existing.entryGeneration,scope:"drone",definition:{...s.catalog.get("owner:414")!,printedCost:6,printedAbilities:{military:7},identityClass:"limited"}};
  }
  const before=s.seat.appliedInfluence;
  expect(chooseAction(s.engine,HUMAN,`sponsor:${s.subjectId}`).ok).toBe(false);
  expect(s.subject.zone).toBe("hand");expect(s.seat.appliedInfluence).toBe(before);
  serviceRestart(s);expect(s.subject.copiedCard).toBeUndefined();
  return s;
}

export function runDroneRecovery(s:CopyEntrySetup,restart=false) {
  const nova=put(s,HUMAN,s.catalog.get("owner:1021")!);s.engine["markNeutralized"](nova);
  const other=put(s,HUMAN,s.catalog.get("owner:414")!);
  other.copiedCard={...structuredClone(s.subject.copiedCard!),generation:other.entryGeneration};s.engine["markNeutralized"](other);
  const general=put(s,HUMAN,s.make("copied-Nova-General","character",{leadership:3},["General"]));
  const hand=put(s,HUMAN,s.make("copied-Nova-cost","event",{},[],"fixture.agenda-round.event"),"hand");
  s.engine["addRelation"]("war",[HUMAN,NARN]);
  const wrong=`fleet-recover:${s.subjectId}:${s.subject.entryGeneration}:${other.id}:${other.entryGeneration}`;
  expect(chooseAction(s.engine,HUMAN,wrong).ok).toBe(false);expect(owned(s,general.id).rotated).toBe(false);expect(owned(s,hand.id).zone).toBe("hand");
  const proper=`fleet-recover:${s.subjectId}:${s.subject.entryGeneration}:${nova.id}:${nova.entryGeneration}`,paid=s.seat.appliedInfluence;
  copyEntryAct(s,proper);copyEntrySettle(s,restart,general.id,hand.id);
  expect(owned(s,nova.id).zone).toBe("hand");expect(owned(s,other.id).zone).toBe("support");
  expect(owned(s,hand.id).zone).toBe("discard");expect(owned(s,general.id).rotated).toBe(true);
  expect(s.subject.rotated).toBe(false);expect(s.seat.appliedInfluence).toBe(paid);
  return s;
}

export function runMutualIllegal(restart=false, mode:"leader"|"membership"|"war"|"limited"="leader") {
  const s=copyEntrySetup("owner:953",undefined,true);
  s.engine.state.isa.exists=true;s.engine.state.isa.members=[HUMAN,NARN];s.engine.state.isa.founderSeat=HUMAN;
  copyEntrySponsor(s,restart);
  const fleet=put(s,NARN,s.make("mutual-illegal-fleet","fleet",{military:8}));
  const target=put(s,LEAGUE,s.make("mutual-illegal-target","fleet",{military:5}));
  if(mode!=="war")s.engine["addRelation"]("war",[HUMAN,LEAGUE]);
  if(mode==="leader")put(s,NARN,s.make("mutual-illegal-leader","character",{leadership:3})).leaderOf=fleet.id;
  if(mode==="membership")s.engine.state.isa.members=[HUMAN];
  const before=s.seat.appliedInfluence;
  if(mode==="limited"){
    s.engine.state.isa.members=[HUMAN,NARN,LEAGUE];
    const source=put(s,LEAGUE,s.make("mutual-limited-fleet","fleet",{military:8}));
    const definition=[...s.catalog.values()].find(card=>card.name==="Limited Strike")!;
    const c=serviceConflict(s,"military",definition);c.type="military";c.initiatorSeat=NARN;c.targetFactionSeat=HUMAN;c.targetRace="Human";
    expect(s.engine["actionOptions"](HUMAN,false).some(option=>option.id===`oppose:${source.id}:${c.id}`)).toBe(false);
    expect(chooseAction(s.engine,HUMAN,`oppose:${source.id}:${c.id}`).ok).toBe(false);
    expect(owned(s,source.id).rotated).toBe(false);
  } else {
    expect(s.engine["actionOptions"](HUMAN,false).some(option=>option.id===`attack:${fleet.id}:${target.id}:outside`)).toBe(false);
    expect(chooseAction(s.engine,HUMAN,`attack:${fleet.id}:${target.id}:outside`).ok).toBe(false);
    expect(owned(s,fleet.id).rotated).toBe(false);
  }
  expect(s.seat.appliedInfluence).toBe(before);serviceRestart(s);
  return s;
}

export function runMutualUnblankable(restart=false) {
  const s=runMutualDefense(copyEntrySetup("owner:953",undefined,true),restart);
  const glitch=put(s,NARN,s.catalog.get("owner:590")!,"hand"),paid=s.other.appliedInfluence;
  expect(chooseAction(s.engine,NARN,`play:${glitch.id}`).ok).toBe(false);
  expect(owned(s,glitch.id).zone).toBe("hand");
  expect(s.other.appliedInfluence).toBe(paid);
  expect(cardTextBlanked(s.engine.state,s.subject,s.catalog)).toBe(false);
  const blankable=put(s,HUMAN,s.catalog.get("owner:1024")!);
  copyEntryAct(s,`play:${glitch.id}`,NARN);copyEntrySettle(s,restart,blankable.id);
  expect(s.other.appliedInfluence-paid).toBe(6);
  expect(cardTextBlanked(s.engine.state,owned(s,blankable.id),s.catalog)).toBe(true);
  expect(cardTextBlanked(s.engine.state,s.subject,s.catalog)).toBe(false);
  const fleet=put(s,NARN,s.make("mutual-after-glitch","fleet",{military:8}));
  const c=s.engine.state.conflicts.find(conflict=>conflict.status==="initiated")!;
  copyEntryAct(s,`oppose:${fleet.id}:${c.id}`);copyEntrySettle(s,restart);
  expect(owned(s,fleet.id).rotated).toBe(true);expect(owned(s,fleet.id).controllerSeat).toBe(NARN);
  return s;
}

export function runMutualSponsorDenied(restart=false) {
  const s=copyEntrySetup("owner:953");
  const paid=s.seat.appliedInfluence;
  expect(chooseAction(s.engine,HUMAN,`sponsor:${s.subjectId}`).ok).toBe(false);
  expect(s.subject.zone).toBe("hand");expect(s.seat.appliedInfluence).toBe(paid);
  serviceRestart(s);expect(s.subject.zone).toBe("hand");
  return s;
}

export function runChangelingAmbassadorDenied(restart=false) {
  const s=copyEntrySetup("owner:226"),paid=s.seat.appliedInfluence;
  const legal=put(s,HUMAN,s.make("changeling-legal-neighbor-one"));
  put(s,HUMAN,s.make("changeling-legal-neighbor-two"));
  copyEntryAct(s,`sponsor:${s.subjectId}`);
  expect(s.engine.state.pending?.options.some(option=>option.id===s.hostId)).toBe(false);
  const before=s.engine.snapshot();
  expect(serviceChoice(s,s.hostId,restart).ok).toBe(false);
  const after=s.engine.snapshot();
  // Rejected commands retain their idempotency receipt; restart omits optional undefined keys.
  expect(JSON.parse(JSON.stringify({...after,receipts:{}}))).toEqual(JSON.parse(JSON.stringify({...before,receipts:{}})));
  expect(s.subject.attachedTo).not.toBe(s.hostId);
  expect(serviceChoice(s,legal.id,restart).ok).toBe(true);
  copyEntrySettle(s,restart);
  expect(s.subject.attachedTo).toBe(legal.id);
  expect(s.subject.zone).toBe("support");expect(s.subject.rotated).toBe(false);expect(s.seat.appliedInfluence).toBe(paid+10);
  return s;
}
