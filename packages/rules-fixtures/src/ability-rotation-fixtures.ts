import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {getBehavior} from "@b5/card-behaviors";
import {currentAbility} from "../../engine-kernel/src/stats";
import {powerSetup,HUMAN,NARN,injectCard,must,play,chooseAction,conflictFor} from "./power-basis-card-fixtures";
export const abilityRotationBehaviors:Record<string,string>={"owner:148":"event.block","owner:494":"event.falsified-orders","owner:1060":"event.pain","owner:1161":"event.psychic-projection","owner:1457":"enhancement.telepath-block"};
export const abilityRotationIds=Object.keys(abilityRotationBehaviors);
export function abilitySetup(id:string){
 const s=powerSetup(id,"hand");s.seat.influenceRating=50;s.other.influenceRating=50;
 for(const [key,ref]of Object.entries(abilityRotationBehaviors))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 const definition=s.catalog.get(id)!;
 const make=(name:string,psi:number,seat=HUMAN)=>{
  const def:CardDefinition={...s.catalog.get("fixture.human.ambassador")!,id:`fixture-ability-${name}`,name,identityKey:`fixture-ability-${name}`,identityClass:"multiple",printedMarks:{},boldTraits:[],printedRace:"Neutral",printedAbilities:{diplomacy:3,intrigue:9,leadership:4,psi}};
  s.catalog.set(def.id,def);const card=injectCard(s.engine,seat,def,"support");card.marks={};return card;
 };
 const payer=make("payer",6),second=make("second",5),target=make("target",id==="owner:1161"?0:3,NARN);
 // Pain compares highest ability: use an actual lower highest, not merely low Psi.
 s.catalog.set(target.definitionId,{...s.catalog.get(target.definitionId)!,printedAbilities:{...s.catalog.get(target.definitionId)!.printedAbilities,intrigue:2}});
 const fleet=injectCard(s.engine,NARN,s.catalog.get("fixture.human.cruiser")!,"support");fleet.printedDelta.military=6-(s.catalog.get(fleet.definitionId)!.printedAbilities.military??0);
 const conflict=conflictFor(s.engine,target.id,"psi");
 s.host.marks={shadow:1};
 return {...s,definition,payer,second,target,fleet,conflict};
}
export type AbilitySetup=ReturnType<typeof abilitySetup>;
export const rating=(s:AbilitySetup,card=s.target,ability:"psi"|"intrigue"|"diplomacy"|"leadership"="psi")=>currentAbility(s.engine.state,s.engine.state.instances[card.id],s.catalog.get(card.definitionId)!,ability,s.catalog);
export function playAbility(s:AbilitySetup){
 const id=s.definition.id;
 if(id==="owner:1457"){
  must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));
  if(s.engine.state.pending?.options.some(o=>o.id===s.payer.id))must(play(s.engine,HUMAN,s.payer.id));
 }else{
  must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));
  if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,id==="owner:494"?s.fleet.id:s.target.id));
  if(s.engine.state.pending?.resume.flow==="event-rotation-cost")must(play(s.engine,HUMAN,s.payer.id));
 }
}
export function usePermission(s:AbilitySetup,target=s.target,payer=s.payer){
 const plan=s.engine["abilityActionPlans"](HUMAN).find(p=>p.payer.id===payer.id)!;expect(plan).toBeDefined();
 must(chooseAction(s.engine,HUMAN,`ability-permission:${plan.id}:${payer.id}`));
 if(s.engine.state.pending?.resume.flow==="ability-permission-target")must(play(s.engine,HUMAN,target.id));
}
export function probeAbilityRotation(def:CardDefinition,peer?:CardDefinition){
 const s=abilitySetup(def.id);playAbility(s);
 if(def.id==="owner:148"){expect(s.payer.rotated).toBe(false);expect(rating(s)).toBe(0);expect(rating(s,s.target,"leadership")).toBe(0);expect(s.seat.appliedInfluence).toBe(3);}
 if(def.id==="owner:494"){expect(s.payer.rotated).toBe(true);expect(s.fleet.rotated).toBe(true);expect(s.seat.appliedInfluence).toBe(0);}
 if(["owner:1060","owner:1161","owner:1457"].includes(def.id)){usePermission(s);expect(s.payer.rotated).toBe(true);expect(s.target.rotated).toBe(def.id!=="owner:1161");if(def.id==="owner:1161")expect(s.target.normalDamage).toBe(1);}
 if(peer){
  const p=abilitySetup(def.id),other=injectCard(p.engine,NARN,peer,"support");other.marks={};
  if(def.id==="owner:494"){
   const event=p.engine["behavior"](p.subject)!.event!;
   const expected=peer.primaryType==="fleet" && currentAbility(p.engine.state,other,peer,"military",p.catalog)<9;
   const legal=p.engine["targetsFor"](HUMAN,"fleet").some(c=>c.id===other.id) && p.engine["eventAdditionalTargetLegal"](HUMAN,event,other);expect(legal).toBe(expected);
  }else if(def.id==="owner:148" && peer.primaryType==="conflict"){
   p.conflict.type=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict?.conflictType??"psi";p.conflict.alternateParticipationAbilities=["psi"];
   const event=p.engine["behavior"](p.subject)!.event!;expect(p.engine["eventAdditionalTargetLegal"](HUMAN,event,p.target)).toBe(true);p.conflict.commitments[0].sourceAbility="intrigue";expect(p.engine["eventAdditionalTargetLegal"](HUMAN,event,p.target)).toBe(false);
  }else if(def.id==="owner:148"){
   p.conflict.commitments.push({instanceId:other.id,entryGeneration:other.entryGeneration,seatId:NARN,sideSeat:NARN,role:"oppose",sourceAbility:"psi",asAbility:"psi"});
   const event=p.engine["behavior"](p.subject)!.event!;expect(p.engine["eventAdditionalTargetLegal"](HUMAN,event,other)).toBe(p.engine["isTeep"](other));
  }else if(def.id==="owner:1161"){
   const event=p.engine["behavior"](p.subject)!.event!;expect(p.engine["eventAdditionalTargetLegal"](HUMAN,event,other)).toBe(peer.primaryType==="character"&&!p.engine["isTeep"](other));
  }else{
   playAbility(p);const plan=p.engine["abilityActionPlans"](HUMAN).find(e=>e.payer.id===p.payer.id)!;
   const compare=plan.spec.compare!,value=compare.target==="highest"?Math.max(...["psi","diplomacy","intrigue","leadership","military"].map(a=>currentAbility(p.engine.state,other,peer,a as "psi",p.catalog))):currentAbility(p.engine.state,other,peer,compare.target,p.catalog);
   expect(p.engine["abilityActionTargets"](plan).some(c=>c.id===other.id)).toBe(peer.primaryType==="character" && (!compare.targetPositive||value>0) && value<rating(p,p.payer));
  }
 }
 return s;
}
export {HUMAN,NARN,must,play,chooseAction,injectCard};
