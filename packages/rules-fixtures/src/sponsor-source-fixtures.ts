import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,injectCard,must,play,chooseAction} from "./power-basis-card-fixtures";
import {cardIrrevocable} from "../../engine-kernel/src/stats";
export const sponsorSourceRefs:Record<string,string>={"owner:88":"event.arms-race","owner:1432":"character.surgeon-of-darkness","owner:1559":"location.transfer-point-io","owner:1583":"group.underground-railroad","owner:1649":"character.wade"};
export const sponsorSourceIds=Object.keys(sponsorSourceRefs);
export function sourceSetup(id:string){const s=powerSetup(id,id==="owner:88"?"hand":"support");s.catalog.set(id,{...s.definition,behaviorRefsByRuleset:{"published-original-v1":sponsorSourceRefs[id]}});return s;}
export function sourcePeer(s:ReturnType<typeof sourceSetup>,type:CardDefinition["primaryType"],peer?:CardDefinition,zone:"hand"|"support"="support"){
 const d:CardDefinition={...s.catalog.get("fixture.human.diplomat")!,id:`source-peer-${type}`,name:`Source peer ${type}`,primaryType:type,subtypes:type==="enhancement"?["Character"]:[],printedRace:"Neutral",raceRestricted:false,printedCost:5,printedAbilities:type==="character"?{psi:4,intrigue:3}:type==="fleet"?{military:4}:{},boldTraits:[],printedMarks:{},personalityKey:null,identityKey:`source-peer-${type}`,identityClass:"multiple",behaviorRefsByRuleset:{}};
 if(peer){s.catalog.set(peer.id,peer);return injectCard(s.engine,HUMAN,peer,zone);}s.catalog.set(d.id,d);return injectCard(s.engine,HUMAN,d,zone);
}
export function probeSponsorSource(definition:CardDefinition,peer?:CardDefinition){
 const s=sourceSetup(definition.id);
 if(definition.id==="owner:88"){
   s.engine.state.tensions["Human->Narn"]=4;const fleet=sourcePeer(s,"fleet",peer?.primaryType==="fleet"?peer:undefined,"hand");
   const foreignDef={...s.catalog.get(fleet.definitionId)!,id:"source-foreign-fleet",identityKey:"source-foreign-fleet",printedRace:"Narn",behaviorRefsByRuleset:{}};s.catalog.set(foreignDef.id,foreignDef);injectCard(s.engine,NARN,foreignDef,"support");
   if(!s.engine["canSponsor"](s.seat,fleet,false,true)){expect(s.engine["armsRaceOptions"](HUMAN,s.subject).some(o=>o.fleetId===fleet.id)).toBe(false);return probeSponsorSource(definition);}
   const before=s.engine["sponsorCost"](s.seat,s.catalog.get(fleet.definitionId)!,undefined,s.host.id);must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="arms-race-target")must(play(s.engine,HUMAN,`Narn:${fleet.id}`));
   if(s.engine.state.pending?.resume.flow==="fleet-mode")must(play(s.engine,HUMAN,"leadership"));
   expect(fleet.zone).toBe("support");expect(s.host.rotated).toBe(true);expect(s.seat.appliedInfluence).toBe(Math.max(0,Number(before)-1));if(s.engine.state.pending?.resume.flow==="arms-race-response")must(play(s.engine,NARN,"decline"));
 }else if(definition.id==="owner:1432"){
   s.subject.zone="innerCircle";s.subject.chaos=2;s.host.rotated=true;must(chooseAction(s.engine,HUMAN,`bank-source-chaos:${s.subject.id}`));must(play(s.engine,HUMAN,"2"));
   const target=sourcePeer(s,"enhancement",peer?.primaryType==="enhancement"?peer:undefined,"hand"),d=s.catalog.get(target.definitionId)!;
   const isCharacter=d.subtypes.some(t=>t.toLowerCase()==="character");expect(s.engine["sourceEnhancementDiscount"](s.seat,d,s.subject.id)).toBe(isCharacter?2:0);
   if(!peer){must(chooseAction(s.engine,HUMAN,`sponsor:${target.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.subject.id));if(s.engine.state.pending?.options.some(o=>o.id===s.host.id))must(play(s.engine,HUMAN,s.host.id));expect(target.zone).toBe("support");expect(s.seat.appliedInfluence).toBe(3);expect(cardIrrevocable(s.engine.state,target,s.catalog)).toBe(true);}
 }else if(definition.id==="owner:1583"){
   const target=sourcePeer(s,"character",peer?.primaryType==="character"?peer:undefined);const legal=s.engine["race"](target)==="Neutral" && s.engine["isTeep"](target);
   const spec=s.engine["behavior"](s.subject)!.group!.activated!;expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,spec,target)).toBe(legal);
   if(legal){must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));if(s.engine.state.pending?.options.some(o=>o.id===target.id))must(play(s.engine,HUMAN,target.id));expect(s.subject.rotated).toBe(true);expect(s.engine["hasCombatRestriction"](target,"no-psi-attacks")).toBe(true);}
 }else if(definition.id==="owner:1649"){
   const target=sourcePeer(s,"character",peer?.primaryType==="character"?peer:undefined);target.loyaltyRace="Narn";target.printedDelta.psi=20;s.engine.state.tensions[`Human->${s.engine["race"](target)}`]=4;
   expect(s.engine["highestPsiRaceTension"](s.seat)).toBe(4);expect(s.engine["factionCostDelta"](s.seat,s.catalog.get(s.subject.definitionId)!,true,undefined,s.subject)).toBe(-4);
 }else{
   const pact=sourcePeer(s,"conflict");s.catalog.set(pact.definitionId,{...s.catalog.get(pact.definitionId)!,name:"Trade Pact"});const target=sourcePeer(s,peer?.primaryType??"enhancement",peer,"hand");
   const candidates=s.engine["sponsorDiscountLocations"](HUMAN,target,s.host);expect(candidates.some(c=>c.id===s.subject.id)).toBe(s.catalog.get(target.definitionId)!.primaryType!=="character");expect(s.engine["locationSponsorSaving"](s.subject)).toBe(1);
   if(!peer){must(chooseAction(s.engine,HUMAN,`sponsor:${target.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));if(s.engine.state.pending?.options.some(o=>o.id===s.host.id))must(play(s.engine,HUMAN,s.host.id));must(play(s.engine,HUMAN,s.subject.id));expect(target.zone).toBe("support");expect(s.seat.appliedInfluence).toBe(4);expect(s.subject.rotated).toBe(true);}
 }
 return s;
}
export {HUMAN,NARN,injectCard,must,play,chooseAction};
