import {expect} from "vitest";
import {OWNER_POOL,catalogMap} from "@b5/card-catalog";
import {getBehavior} from "@b5/card-behaviors";
import type {AbilityName,CardDefinition} from "@b5/rules-api";
import {preDamageAbility} from "../../engine-kernel/src/stats";
import {factionStatSetup,statPeer,statRating} from "./faction-stat-fixtures";
import {HUMAN,NARN,must,play,factionOf} from "./helpers";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
export const abilityTradeIds=["owner:13","owner:19","owner:237","owner:1363","owner:1658"];
export const abilities:AbilityName[]=["diplomacy","intrigue","psi","leadership","military"];
export function abilityTradeSetup(id:string,counterpart?:CardDefinition){
 const s=factionStatSetup(id);s.seat.race="Human";
 let first=statPeer(s,"Human","character",6,HUMAN),second=statPeer(s,"Human","character",0,HUMAN),payer=statPeer(s,"Human","character",7,HUMAN),enemy=statPeer(s,"Narn","character",8,NARN);
 const set=(card:typeof first,values:Partial<Record<AbilityName,number>>)=>{const d=s.engine["deps"].catalog.get(card.definitionId)!;s.engine["deps"].catalog.set(d.id,{...d,printedAbilities:values});};
 set(first,{diplomacy:6,intrigue:4,psi:5,leadership:3});set(payer,{diplomacy:0,intrigue:2,psi:7,leadership:0});
 if(id==="owner:13"){const alternate=statPeer(s,"Human","character",1,HUMAN);set(alternate,{psi:1});}
 if(counterpart){first.zone="removed";first=injectCard(s.engine,HUMAN,counterpart,"support");first.marks={};}
 return {...s,first,second,payer,enemy};
}
export type AbilityTradeSetup=ReturnType<typeof abilityTradeSetup>;
export function beginTrade(s:AbilityTradeSetup){return chooseAction(s.engine,HUMAN,`play:${s.subject.id}`);}
export function finishMeeting(s:AbilityTradeSetup,target=s.first.id,payer=s.payer.id){const result=beginTrade(s);if(!result.ok)return result;if(s.engine.state.pending?.resume.flow==="target"){const result=play(s.engine,HUMAN,target);if(!result.ok)return result;}return s.engine.state.pending?.resume.flow==="event-rotation-cost"?play(s.engine,HUMAN,payer):result;}
export function tradeCharacters(s:AbilityTradeSetup){return Object.values(s.engine.state.instances).filter(c=>c.controllerSeat===HUMAN&&["support","innerCircle"].includes(c.zone)&&s.engine["deps"].catalog.get(c.definitionId)!.primaryType==="character");}
export function probeAbilityTrade(id:string,counterpart?:CardDefinition){
 const s=abilityTradeSetup(id,counterpart),spec=getBehavior(s.definition.behaviorRefsByRuleset["published-original-v1"])!.event!;
 const peers=tradeCharacters(s),before=new Map(peers.map(c=>[c.id,abilities.map(a=>statRating(s,c,a))])),enemyBefore=abilities.map(a=>statRating(s,s.enemy,a));
 const paid=s.seat.appliedInfluence;
 if(id==="owner:13"){
  const legal=s.engine["eventAdditionalTargetLegal"](HUMAN,spec,s.first)&&s.engine["deps"].catalog.get(s.first.definitionId)!.primaryType==="character";
  if(!legal){expect(legal).toBe(false);expect(s.engine["targetsFor"](HUMAN,"character").filter(c=>s.engine["eventAdditionalTargetLegal"](HUMAN,spec,c)).some(c=>c.id===s.first.id)).toBe(false);return s;}
  const old=abilities.map(a=>statRating(s,s.first,a));must(finishMeeting(s));expect(s.payer.rotated).toBe(true);expect(abilities.map(a=>statRating(s,s.first,a))).toEqual(old.map(v=>v>0?v+4:0));expect(s.seat.appliedInfluence-paid).toBe(1);
 }else{
  const trade=spec.abilityTrade!,qualified=peers.filter(c=>trade.teeps?preDamageAbility(s.engine.state,{...c,neutralized:false},s.engine["deps"].catalog.get(c.definitionId)!,"psi",s.engine["deps"].catalog)>0:statRating(s,c,trade.ability)>0).map(c=>c.id);
  must(beginTrade(s));expect(s.seat.appliedInfluence-paid).toBe(qualified.length);
  for(const c of peers)expect(abilities.map(a=>statRating(s,c,a))).toEqual(before.get(c.id)!.map((v,i)=>Math.max(0,v+(abilities[i]===trade.ability&&qualified.includes(c.id)?1:0)-(trade.penalties.includes(abilities[i])?1:0))));
  if(counterpart&&counterpart.primaryType!=="character")expect(abilities.map(a=>statRating(s,s.first,a))).toEqual(abilities.map(a=>preDamageAbility(s.engine.state,s.first,counterpart,a,s.engine["deps"].catalog)));
 }
 expect(abilities.map(a=>statRating(s,s.enemy,a))).toEqual(enemyBefore);expect(s.subject.zone).toBe("discard");expect(s.seat.influenceRating).toBe(50);return s;
}
export {HUMAN,NARN,must,play,factionOf,chooseAction,conflictFor,statPeer,statRating,injectCard,OWNER_POOL,catalogMap};
