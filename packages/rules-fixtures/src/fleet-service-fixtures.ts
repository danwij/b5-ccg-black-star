import {expect} from "vitest";
import {OWNER_POOL} from "@b5/card-catalog";
import type {CardDefinition} from "@b5/rules-api";
import {currentAbility} from "../../engine-kernel/src/stats";
import {getBehavior} from "@b5/card-behaviors";
import {HUMAN,NARN,must,play,factionOf} from "./helpers";
import {injectCard} from "./card-matrix/inject";
import {chooseAction} from "./passive-wave-fixtures";
import {factionStatSetup,enterFactionStat,statPeer} from "./faction-stat-fixtures";
export const fleetServiceIds=["owner:408","owner:527","owner:1047","owner:1189","owner:1064"];
export const serviceCard=(id:string)=>OWNER_POOL.find(card=>card.id===id)!;
export function serviceSetup(id:string) {
 const s=factionStatSetup(id);s.seat.influenceRating=50;if(id==="owner:1047")s.sponsor.loyaltyRace="Human";
 const target=statPeer(s,id==="owner:408"?"Narn":"Drakh","fleet",id==="owner:1047"?12:4,id==="owner:408"?NARN:HUMAN);
 if(id==="owner:527"||id==="owner:1047")target.normalDamage=3;
 const host=statPeer(s,"Human","character",10,HUMAN);s.engine["deps"].catalog.get(host.definitionId)!.boldTraits=["Media."];
 const sponsor=id==="owner:1047"?statPeer(s,"Drakh","character",10,HUMAN):s.sponsor;if(id==="owner:1047")sponsor.zone="innerCircle";
 return {...s,sponsor,target,host};
}
export type ServiceSetup=ReturnType<typeof serviceSetup>;
export function sponsorService(s:ServiceSetup,factionSeat=HUMAN) {
 if(s.definition.primaryType==="fleet")enterFactionStat(s);
 else {must(chooseAction(s.engine,HUMAN,"sponsor:"+s.subject.id));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));if(s.engine.state.pending?.options.some(o=>o.id===s.host.id))must(play(s.engine,HUMAN,s.host.id));if(s.engine.state.pending?.resume.flow==="enhance-faction")must(play(s.engine,HUMAN,factionSeat));expect(s.subject.zone).toBe("support");}
 s.engine.state.pending=null;s.engine.state.phase="action";s.engine.state.activeSeat=HUMAN;s.engine.state.passMarks=[];
}
export function activateService(s:ServiceSetup) {must(chooseAction(s.engine,HUMAN,"activate:"+s.subject.id));if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,s.target.id));}
export function probeFleetService(definition:CardDefinition,counterpart?:CardDefinition) {
 const s=serviceSetup(definition.id);sponsorService(s);
 if(definition.id==="owner:408") {activateService(s);expect(s.target.rotated).toBe(true);expect(s.target.normalDamage).toBe(1);}
 if(definition.id==="owner:527") {must(chooseAction(s.engine,HUMAN,`free-repair:${s.target.id}:${s.subject.id}`));expect(s.target.normalDamage).toBe(1);}
 if(definition.id==="owner:1047") {activateService(s);expect(s.target.normalDamage).toBe(0);expect(s.target.rotated).toBe(false);}
 if(definition.id==="owner:1189") {const before=s.engine["sponsorCost"](s.seat,s.definition);for(const species of ["Gaim","Drazi"]) {const c=statPeer(s,"Non-Aligned","character",10,HUMAN);c.zone="innerCircle";s.engine["deps"].catalog.get(c.definitionId)!.species=[species];}expect(s.engine["sponsorCost"](s.seat,s.definition)).toBe(typeof before==="number"?Math.max(0,before-1):before);}
 if(definition.id==="owner:1064") {expect(s.engine["markTotal"](s.host,"doom")).toBe(1);expect(s.seat.temporaryInfluence).toBe(1);}
 if(counterpart) {
  const peer=injectCard(s.engine,NARN,counterpart,"support");peer.marks={};
  if(definition.id==="owner:408"&&counterpart.primaryType==="fleet") {s.subject.rotated=false;const a=getBehavior(definition.behaviorRefsByRuleset["published-original-v1"])!.fleet!.activated!;const lower=currentAbility(s.engine.state,peer,counterpart,"military",s.engine["deps"].catalog)<currentAbility(s.engine.state,s.subject,s.definition,"military",s.engine["deps"].catalog);expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,a,peer)).toBe(lower);peer.rotated=true;expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,a,peer)).toBe(false);}
  if(definition.id==="owner:1064"&&counterpart.primaryType==="character") {expect(s.engine["enhancementAttachmentLegal"](s.subject,peer)).toBe(counterpart.boldTraits.some(t=>/media/i.test(t)));}
  if(definition.id==="owner:1047"&&counterpart.primaryType==="fleet") {peer.controllerSeat=HUMAN;peer.normalDamage=1;const a=getBehavior(definition.behaviorRefsByRuleset["published-original-v1"])!.enhancement!.activated!;expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,a,peer)).toBe(["Drakh","Shadow"].includes(counterpart.printedRace??""));}
  if(definition.id==="owner:527"&&counterpart.primaryType==="fleet") {peer.controllerSeat=HUMAN;peer.normalDamage=1;expect(s.engine["freeRepairSources"](HUMAN,peer).some(c=>c.id===s.subject.id)).toBe(counterpart.printedRace==="Drakh"&&(counterpart.printedAbilities.military??0)<=5);}
  if(definition.id==="owner:1189"&&counterpart.primaryType==="character") {peer.controllerSeat=HUMAN;peer.zone="innerCircle";const expected=new Set(Object.values(s.engine.state.instances).filter(c=>c.controllerSeat===HUMAN&&c.zone==="innerCircle"&&s.engine["deps"].catalog.get(c.definitionId)?.primaryType==="character"&&s.engine["deps"].catalog.get(c.definitionId)?.printedRace==="Non-Aligned").flatMap(c=>s.engine["deps"].catalog.get(c.definitionId)!.species)).size;expect(s.engine["sponsorCost"](s.seat,s.definition)).toBe(Math.max(0,(s.definition.printedCost??0)-Math.floor(expected/2)));}
 }
 return s;
}
