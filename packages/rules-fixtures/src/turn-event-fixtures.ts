import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {currentAbility} from "../../engine-kernel/src/stats";
import {powerSetup,HUMAN,NARN,injectCard,must,play,chooseAction,conflictFor} from "./power-basis-card-fixtures";
export const turnEventBehaviors:Record<string,string>={"owner:126":"event.behind-the-curve","owner:238":"event.cloud-of-doom","owner:931":"event.mob-violence","owner:1123":"event.precise-targeting","owner:1500":"event.the-opposition-rises"};
export const turnEventIds=Object.keys(turnEventBehaviors);
export function turnEventSetup(id:string){
 const s=powerSetup(id,"hand");s.seat.influenceRating=50;s.other.influenceRating=50;s.other.unrest=3;if(id==="owner:1500")s.seat.unrest=2;
 for(const [key,ref]of Object.entries(turnEventBehaviors))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 const make=(name:string,type:"character"|"fleet"="character",seat=HUMAN)=>{
  const def:CardDefinition={...s.catalog.get("fixture.human.ambassador")!,id:`fixture-turn-${name}`,name,identityKey:`fixture-turn-${name}`,identityClass:"multiple",startingAmbassador:false,printedCost:3,printedMarks:{},boldTraits:[],behaviorRefsByRuleset:{},printedRace:"Human",primaryType:type,printedAbilities:type==="fleet"?{military:name==="target"?4:10}:{diplomacy:20,intrigue:6,leadership:0,psi:0}};
  s.catalog.set(def.id,def);const card=injectCard(s.engine,seat,def,"support");card.marks={};return card;
 };
 const attacker=make("attacker",id==="owner:1123"?"fleet":"character"),target=make("target",id==="owner:1123"?"fleet":"character",NARN),leader=make("leader","character",NARN);
 if(id==="owner:1123")leader.leaderOf=target.id;
 return {...s,make,attacker,target,leader,definition:s.catalog.get(id)!};
}
export type TurnEventSetup=ReturnType<typeof turnEventSetup>;
export function castTurnEvent(s:TurnEventSetup,seat=HUMAN){must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,s.engine.state.factions.find(f=>f.seatId===seat)!.ambassadorInstanceId!));}
export function turnAttack(s:TurnEventSetup){const c=conflictFor(s.engine,s.target.id,s.definition.id==="owner:1123"?"military":"intrigue");must(chooseAction(s.engine,s.attacker.controllerSeat,`attack:${s.attacker.id}:${s.target.id}:${c.id}`));return c;}
export function probeTurnEvent(def:CardDefinition,peer?:CardDefinition){
 expect(def.behaviorRefsByRuleset["published-original-v1"]).toBe(turnEventBehaviors[def.id]);
 const s=turnEventSetup(def.id);castTurnEvent(s);
 if(def.id==="owner:126"){
  const c=s.make("late");s.engine["moveZone"](c,"hand");s.engine["enterPlay"](c,"support",HUMAN,"sponsor");expect(currentAbility(s.engine.state,c,s.catalog.get(c.definitionId)!,"intrigue",s.catalog)).toBe(3);
 }else if(def.id==="owner:238"){
  s.attacker.marks.doom=2;turnAttack(s);expect(s.attacker.normalDamage).toBe(8);expect(s.target.normalDamage).toBe(4);
 }else if(def.id==="owner:931"){
  turnAttack(s);expect(s.target.normalDamage).toBe(9);expect(s.attacker.normalDamage).toBe(6);
 }else if(def.id==="owner:1123"){
  s.target.severeDamage=2;turnAttack(s);expect(s.target.severeDamage).toBe(8);expect(s.leader.severeDamage).toBe(6);expect(s.leader.neutralized).toBe(true);
 }else{
  expect(s.engine["eventInfluenceCost"](HUMAN,s.subject,null)).toBe(1+s.seat.unrest);
  expect(s.engine["eventInfluenceCost"](NARN,s.subject,null)).toBe(1);
 }
 if(peer){
  const p=turnEventSetup(def.id);castTurnEvent(p);const card=injectCard(p.engine,def.id==="owner:1500"?HUMAN:NARN,peer,"hand");card.marks={};
  if(def.id==="owner:126"){
   p.engine["enterPlay"](card,"support",NARN,"putIntoPlay");const before=currentAbility(p.engine.state,card,peer,"intrigue",p.catalog);p.engine["applySponsoredAbilityRules"](card);const after=currentAbility(p.engine.state,card,peer,"intrigue",p.catalog);expect(after).toBe(["character","fleet"].includes(peer.primaryType)?Math.ceil(before/2):before);
  }else if(def.id==="owner:238"){
   p.engine["enterPlay"](card,"support",NARN,"putIntoPlay");card.marks.doom=1;const doom=p.engine["markTotal"](card,"doom"),threshold=p.engine["neutralizationThreshold"](card),neutralizes=peer.primaryType==="character" && doom>0 && doom>=threshold;p.engine["markRotated"](card);expect(card.normalDamage).toBe(peer.primaryType!=="character" || neutralizes?0:doom);if(peer.primaryType==="character"){expect(card.neutralized).toBe(neutralizes);expect(card.severeDamage).toBe(neutralizes?Math.max(0,doom-threshold):0);}
  }else if(def.id==="owner:931"){
   // Peer identity determines whether a same-race character attack receives the bonus.
   p.attacker.definitionId=peer.id;const expected=peer.primaryType==="character" && !!p.engine["race"](p.attacker) && p.engine["race"](p.attacker)!=="Neutral" && p.engine["race"](p.attacker)===p.engine["race"](p.target)?3:0;
   expect(p.engine["sameRaceAttackBonus"](p.attacker,p.target)).toBe(expected);
  }else if(def.id==="owner:1123"){
   p.attacker.definitionId=peer.id;p.target.neutralized=true;p.engine["applyFleetSevereToLeaders"](p.target,2,p.attacker.id);expect(p.leader.severeDamage).toBe(peer.primaryType==="fleet"?2:0);
  }else{
   const quote=p.engine["sponsorCost"](p.seat,peer),eventQuote=p.engine["eventInfluenceCost"](HUMAN,card,null);
   if(peer.primaryType==="conflict" || peer.primaryType==="contingency")expect(p.engine["canSponsor"](p.seat,card)).toBe(false);
   p.engine.state.turnRules=[];
   const ordinary=p.engine["sponsorCost"](p.seat,peer);
   if(peer.primaryType==="event")expect(eventQuote-p.engine["eventInfluenceCost"](HUMAN,card,null)).toBe(2);
   else if(peer.primaryType!=="conflict" && peer.primaryType!=="contingency"){
    if(typeof quote==="number" && typeof ordinary==="number")expect(quote-ordinary).toBe(2);
    else expect(quote).toBe(ordinary);
   }
   expect(p.engine["eventInfluenceCost"](HUMAN,p.subject,null)).toBe(1);
  }
 }
 return s;
}
export {HUMAN,NARN,injectCard,must,play,chooseAction,conflictFor};
