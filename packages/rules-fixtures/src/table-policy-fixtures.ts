import {expect} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import {catalogMap} from "@b5/card-catalog";
import type {AbilityName,CardDefinition} from "@b5/rules-api";
import {activeFreeTrade,currentAbility,effectiveBabylonInfluence,effectiveInfluenceRating,powerOf,shadowWarThreshold,tableCharacterResistance} from "../../engine-kernel/src/stats";
import {factionStatSetup,statPeer} from "./faction-stat-fixtures";
import {HUMAN,NARN,must,play,factionOf} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";

export const tablePolicyIds=["owner:751","owner:1032","owner:1112","owner:1517","owner:1730"];
export function tablePolicySetup(id:string,counterpart?:CardDefinition){
 const s=factionStatSetup(id),other=factionOf(s.engine,NARN),catalog=s.engine["deps"].catalog;other.influenceRating=50;
 const hope=[...catalog.values()].find(def=>def.behaviorRefsByRuleset["published-original-v1"]==="agenda.hope-of-peace")!;
 for(const card of Object.values(s.engine.state.instances))if(card.zone==="agenda")s.engine["removeInstance"](card,"discard");
 const agenda=injectCard(s.engine,NARN,counterpart?.primaryType==="agenda"?counterpart:hope,"agenda");
 const peer=counterpart?.primaryType==="character"?injectCard(s.engine,NARN,counterpart,"support"):statPeer(s,"Narn","character",10,NARN);
 if(!counterpart || counterpart.primaryType!=="character"){
  const def={...catalog.get(peer.definitionId)!,boldTraits:["Member of the Kha'Ri."]};catalog.set(def.id,def);
 }
 const member=statPeer(s,"Narn","character",10,HUMAN);catalog.set(member.definitionId,{...catalog.get(member.definitionId)!,boldTraits:["Member of the Kha'Ri."]});
 const trade={id:"policy-trade",kind:"free-trade" as const,parties:[HUMAN,NARN],duringCivilWar:false};s.engine.state.relations=[trade];
 s.engine.state.tensions["Narn->Human"]=3;s.engine.state.tensions["Human->Narn"]=3;
 // A Narn sponsor is not an excuse to alter the raw printing or a sampled character's loyalty.
 if(id==="owner:751")s.engine.state.tensions["Narn->Narn"]=3;
 s.engine.state.babylon5Influence=19;
 const sample=counterpart && ["event","location","enhancement"].includes(counterpart.primaryType)?injectCard(s.engine,HUMAN,counterpart,counterpart.primaryType==="event"?"hand":"support"):undefined;
 return {...s,other,catalog,agenda,peer,member,trade,sample};
}
export type TablePolicySetup=ReturnType<typeof tablePolicySetup>;
export function enterTablePolicy(s:TablePolicySetup){
 let result=chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`);if(!result.ok)return result;
 for(let n=0;n<5;n++){
  const p=s.engine.state.pending;
  if(p?.resume.flow==="sponsor-pick")result=play(s.engine,p.chooserSeat,s.sponsor.id);
  else if(p?.resume.flow==="attach-enhancement")result=play(s.engine,p.chooserSeat,s.agenda.id);
  else break;
  if(!result.ok)return result;
 }
 return result;
}
export const policyAbility=(s:TablePolicySetup,ability:AbilityName="diplomacy")=>currentAbility(s.engine.state,s.engine.state.instances[s.peer.id],s.catalog.get(s.peer.definitionId)!,ability,s.catalog);
export const policyPower=(s:TablePolicySetup)=>powerOf(factionOf(s.engine,NARN),s.engine.state,s.catalog);
export function policyAgendaBonus(s:TablePolicySetup){
 const was=s.agenda.suppressed;s.agenda.suppressed=true;const base=policyPower(s);s.agenda.suppressed=was;return policyPower(s)-base;
}
export function probeTablePolicy(id:string,counterpart?:CardDefinition){
 const s=tablePolicySetup(id,counterpart),abilityBefore=policyAbility(s),powerBefore=policyPower(s),beforeThreshold=shadowWarThreshold(s.engine.state,s.catalog);
 if(id==="owner:1730")injectCard(s.engine,HUMAN,s.catalog.get(s.agenda.definitionId)!,"agenda");
 if(s.sample?.definitionId===s.definition.id && (["limited","unique"].includes(s.definition.identityClass) || getBehavior(s.definition.behaviorRefsByRuleset["published-original-v1"])?.enhancement?.global)){
  const paid=s.seat.appliedInfluence,rotated=s.sponsor.rotated;expect(enterTablePolicy(s).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");expect(s.engine.state.instances[s.sample.id].zone).toBe("support");expect(s.engine.state.factions.find(seat=>seat.seatId===HUMAN)!.appliedInfluence).toBe(paid);expect(s.engine.state.instances[s.sponsor.id].rotated).toBe(rotated);return s;
 }
 const bonus=policyAgendaBonus(s);must(enterTablePolicy(s));expect(s.seat.appliedInfluence).toBe(s.sample?.definitionId==="owner:1546"?Math.ceil((s.definition.printedCost??0)/2):s.definition.printedCost??0);
 expect(s.subject.zone).toBe("support");expect(s.subject.faceDown).toBe(false);
 if(id==="owner:751"){
  const def=s.catalog.get(s.peer.definitionId)!,khari=def.boldTraits.some(trait=>/kha'ri/i.test(trait)),member=def.boldTraits.some(trait=>/member of the kha'ri/i.test(trait));
  expect(policyAbility(s)).toBe(abilityBefore+(khari?1:0));expect(tableCharacterResistance(s.engine.state,s.peer,s.catalog)).toBe(member?1:0);
 }else if(id==="owner:1032"){
  expect(s.subject.attachedTo).toBe(s.agenda.id);expect(policyPower(s)).toBe(powerBefore-bonus+Math.ceil(bonus/2));
  expect(s.engine["enhancementAttachmentLegal"](s.subject,s.peer)).toBe(false);
 }else if(id==="owner:1730"){
  expect(policyAgendaBonus(s)).toBe(0);expect(policyPower(s)).toBe(powerBefore-bonus);
 }else if(id==="owner:1517"){
  const threshold=beforeThreshold+Math.floor(effectiveBabylonInfluence(s.engine.state,s.catalog)/5);expect(shadowWarThreshold(s.engine.state,s.catalog)).toBe(threshold);
  s.engine.state.shadowInfluence=threshold-1;s.engine["checkShadowWarThreshold"]();expect(s.engine.state.shadowWar).toBe(false);
  s.engine.state.vorlonInfluence=threshold;s.engine["checkShadowWarThreshold"]();expect(s.engine.state.shadowWar).toBe(true);
 }else{
  expect(activeFreeTrade(s.engine.state,s.trade,s.catalog)).toBe(true);
  const rating=effectiveInfluenceRating(s.engine.state,s.seat,s.catalog),locationBonus=counterpart?.primaryType==="location" ? getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.location?.controllerInfluenceWhileFreeTrade??0 : 0;
  s.engine.state.tensions["Human->Narn"]=4;expect(activeFreeTrade(s.engine.state,s.trade,s.catalog)).toBe(false);
  expect(s.engine.state.relations).toContain(s.trade);expect(effectiveInfluenceRating(s.engine.state,s.seat,s.catalog)).toBe(rating-locationBonus);
  if(s.sample && counterpart?.primaryType==="event" && getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.event?.requireFreeTrade)expect(s.engine["eventPlayLegal"](HUMAN,s.sample)).toBe(false);
  s.engine.state.tensions["Human->Narn"]=3;expect(activeFreeTrade(s.engine.state,s.trade,s.catalog)).toBe(true);expect(effectiveInfluenceRating(s.engine.state,s.seat,s.catalog)).toBe(rating);
 }
 return s;
}
export {HUMAN,NARN,must,play,factionOf,chooseAction,injectCard,statPeer,catalogMap};
