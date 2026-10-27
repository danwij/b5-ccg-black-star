import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,conflictFor,injectCard} from "./power-basis-card-fixtures";
export const allegianceIds=["owner:95","owner:1002","owner:1482","owner:1631","owner:1653"];
export function allegianceSetup(id:string){
 const s=powerSetup(id,"hand");s.subject.marks={};s.seat.influenceRating=80;s.seat.appliedInfluence=0;s.other.influenceRating=80;s.other.appliedInfluence=0;s.host.marks={vorlon:3};s.engine.state.preferences[HUMAN].autoDeclineOptional=false;s.engine.state.preferences[NARN].autoDeclineOptional=false;
 const base=s.catalog.get("fixture.human.cruiser")!,locDef:CardDefinition={...base,id:`fixture.allegiance-location-${s.engine.state.nextSerial}`,identityKey:`fixture.allegiance-location-${s.engine.state.nextSerial}`,primaryType:"location",subtypes:[],printedRace:"Human",printedMarks:{},printedAbilities:{military:10},behaviorRefsByRuleset:{}};s.catalog.set(locDef.id,locDef);const location=injectCard(s.engine,HUMAN,locDef,"support"),enemyLocation=injectCard(s.engine,NARN,{...locDef,id:locDef.id,printedRace:"Human"},"support");
 const charDef:CardDefinition={...s.catalog.get("fixture.human.diplomat")!,id:`fixture.allegiance-character-${s.engine.state.nextSerial}`,identityKey:`fixture.allegiance-character-${s.engine.state.nextSerial}`,printedMarks:{},printedAbilities:{diplomacy:8,intrigue:8,psi:8,leadership:8},behaviorRefsByRuleset:{}};s.catalog.set(charDef.id,charDef);const character=injectCard(s.engine,HUMAN,charDef,"support");
 const conflict=conflictFor(s.engine,character.id,"military");conflict.commitments=[];conflict.targetLocationId=enemyLocation.id;
 return {...s,character,location,enemyLocation,get conflict(){return s.engine.state.conflicts.find(c=>c.id===conflict.id)!;},get subject(){return s.engine.state.instances[s.subject.id];},get host(){return s.engine.state.instances[s.host.id];},get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!;},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!;}};
}
export type AllegianceSetup=ReturnType<typeof allegianceSetup>;
export function sponsorAllegiance(s:AllegianceSetup,destination=HUMAN){
 let result=chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`);
 for(let n=0;n<25 && result.ok;n++){
  const p=s.engine.state.pending;if(!p || p.resume.flow==="action")break;
  const option=p.kind==="response"?"decline":p.resume.flow==="sponsor-pick"?s.host.id:p.resume.flow==="enhance-faction"?destination:["sponsor-enhancement-host","attach-enhancement"].includes(String(p.resume.flow))?s.location.id:undefined;
  if(!option)throw new Error(`Unexpected sponsorship flow ${p.resume.flow}`);result=play(s.engine,p.chooserSeat,option);
 }
 return result;
}
export function activateAllegiance(s:AllegianceSetup,actor=HUMAN){s.engine.state.phase="action";s.engine.state.substep="action";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(actor);const result=chooseAction(s.engine,actor,`activate:${s.subject.id}`);return result;}
export function selectConflict(s:AllegianceSetup,actor=HUMAN){const r=activateAllegiance(s,actor);must(r);if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,actor,s.conflict.id));}
export function allegianceSnapshot(s:AllegianceSetup){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of [HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function allegianceRating(s:AllegianceSetup,id:string,ability:"military"|"diplomacy"="military"){const card=s.engine.state.instances[id];return currentAbility(s.engine.state,card,s.catalog.get(card.definitionId)!,ability,s.catalog);}
export function probeAllegiance(definition:CardDefinition,counterpart?:CardDefinition){
 const s=allegianceSetup(definition.id);
 if(definition.id==="owner:1631" && counterpart?.primaryType==="location"){s.location.zone="removed";s.location=injectCard(s.engine,HUMAN,counterpart,"support");s.location.marks={};}
 const baseMilitary=allegianceRating(s,s.location.id),baseCharacter=allegianceRating(s,s.character.id,"diplomacy");
 if(definition.id==="owner:1631" && !s.engine["enhancementAttachmentLegal"](s.subject,s.location)){expect(s.engine["enhancementAttachmentLegal"](s.subject,s.location)).toBe(false);return s;}
 must(sponsorAllegiance(s));expect(s.subject.zone).toBe("support");
 if(counterpart?.primaryType==="conflict"){const spec=getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.conflict;s.conflict.type=spec?.conflictType??"diplomacy";s.conflict.multiSide=spec?.multiSide??false;}
 if(definition.id==="owner:95"){
  if(counterpart?.primaryType==="location"){const c=injectCard(s.engine,NARN,counterpart,"support");s.conflict.targetLocationId=c.id;}
  if(s.conflict.type!=="military"){expect(activateAllegiance(s).ok).toBe(false);return s;}
  const before=s.seat.appliedInfluence;selectConflict(s);must(play(s.engine,HUMAN,`support:${HUMAN}:3`));expect(s.seat.appliedInfluence).toBe(before+3);expect(s.conflict.strengthAdjustments?.at(-1)?.amount).toBe(6);expect(s.conflict.commitments).toEqual([]);
 }else if(definition.id==="owner:1002"){
  const target=counterpart && ["character","fleet"].includes(counterpart.primaryType)?injectCard(s.engine,HUMAN,counterpart,"support"):s.character;
  const type=s.catalog.get(target.definitionId)!.primaryType;if(type==="character")target.marks.vorlon=1;s.engine.state.instances[s.other.ambassadorInstanceId!].marks={shadow:1};s.host.marks={};s.conflict.initiatorSeat=NARN;
  const blocked=!s.conflict.multiSide && (type==="character" || s.catalog.get(target.definitionId)!.printedRace==="Vorlon");expect(s.engine["abilityUseAllowed"](target,"diplomacy","support",s.conflict)).toBe(!blocked);expect(s.engine["abilityUseAllowed"](target,"diplomacy","oppose",s.conflict)).toBe(true);
 }else if(definition.id==="owner:1482"){
  s.conflict.type="diplomacy";s.conflict.commitments=[{instanceId:s.character.id,entryGeneration:s.character.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"}];s.engine.state.phase="resolution";s.engine["scoreConflict"](s.conflict);expect(s.conflict.won).toBe(true);expect(s.subject.effectCounters?.dreaming).toBe(1);s.conflict.status="initiated";s.conflict.won=null;s.engine.state.phase="action";selectConflict(s);must(play(s.engine,HUMAN,s.conflict.multiSide?`support:${HUMAN}:1`:"oppose:1"));expect(s.subject.effectCounters?.dreaming).toBe(0);expect(s.subject.zone).toBe("support");expect(s.conflict.strengthAdjustments?.at(-1)?.amount).toBe(1);
 }else if(definition.id==="owner:1631"){
  expect(s.subject.attachedTo).toBe(s.location.id);expect(allegianceRating(s,s.location.id)).toBe(baseMilitary+5);s.conflict.targetLocationId=s.location.id;s.conflict.behaviorId=counterpart?.primaryType==="conflict"?counterpart.behaviorRefsByRuleset["published-original-v1"]!:"fixture.conflict.elder-mark";const gate=getBehavior(s.conflict.behaviorId)?.conflict?.requireFactionMarks;expect(allegianceRating(s,s.location.id)).toBe(baseMilitary+5+(gate?.mark==="shadow"&&gate.amount>0?10:0));s.conflict.targetLocationId=s.enemyLocation.id;expect(allegianceRating(s,s.location.id)).toBe(baseMilitary+5);expect(s.engine["markTotal"](s.location,"vorlon")).toBe(1);
 }else{
  if(counterpart?.primaryType==="character"){const c=injectCard(s.engine,HUMAN,counterpart,"support");c.marks={};s.subject.suppressed=true;const before=allegianceRating(s,c.id,"diplomacy");s.subject.suppressed=false;expect(allegianceRating(s,c.id,"diplomacy")).toBe(Math.max(0,before-1));}
  expect(allegianceRating(s,s.character.id,"diplomacy")).toBe(Math.max(0,baseCharacter-1));if(s.conflict.type!=="military"){expect(activateAllegiance(s).ok).toBe(false);return s;}selectConflict(s);expect(s.subject.rotated).toBe(true);expect(s.conflict.strengthAdjustments?.at(-1)?.amount).toBe(2);
 }
 allegianceSnapshot(s);return s;
}
export {HUMAN,NARN,must,play,chooseAction,conflictFor,injectCard};
