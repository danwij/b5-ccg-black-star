import {expect} from "vitest";
import {Engine} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,injectCard} from "./power-basis-card-fixtures";
export const pricingRefs:Record<string,string>={"owner:373":"character.disaffected-centauri","owner:374":"character.disaffected-human","owner:375":"character.disaffected-minbari","owner:376":"character.disaffected-narn","owner:1234":"character.reprogrammer"};
export const pricingIds=Object.keys(pricingRefs);
export function pricingSetup(id="owner:373",peer?:CardDefinition){const s=powerSetup(id,"hand");for(const[key,ref]of Object.entries(pricingRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 const race=s.engine["behavior"](s.subject)?.character?.disaffectedSponsorRace??"Human";s.seat.race=race==="Human"&&id!=="owner:1234"?"Narn":"Human";s.host.loyaltyRace=s.seat.race;s.seat.influenceRating=60;if(id==="owner:1234")s.host.marks.conspiracy=3;
 for(const seat of s.engine.state.factions)s.engine.state.preferences[seat.seatId]={autoDeclineOptional:false};
 const base=peer??s.catalog.get("fixture.human.diplomat")!,definition=peer??{...base,id:`fixture.pricing-${race}`,name:`Pricing ${race}`,printedRace:race,printedCost:8,printedAbilities:{diplomacy:3},boldTraits:[],behaviorRefsByRuleset:{"published-original-v1":"character.vanilla"}};s.catalog.set(definition.id,definition);const target=injectCard(s.engine,HUMAN,definition,"hand");
 return{...s,race,get subject(){return s.engine.state.instances[s.subject.id]},get target(){return s.engine.state.instances[target.id]},get host(){return s.engine.state.instances[s.host.id]},get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!}};
}
export type PricingSetup=ReturnType<typeof pricingSetup>;
export function nextPricingAction(s:PricingSetup){s.engine.state.turn++;s.engine.state.phase="action";s.engine.state.substep="action";for(const f of s.engine.state.factions)f.appliedInfluence=0;for(const c of Object.values(s.engine.state.instances))c.rotated=false;}
export function sponsor(s:PricingSetup,id=s.subject.id,payer=s.host.id){must(chooseAction(s.engine,HUMAN,`sponsor:${id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,payer));}
export function enterPricing(s:PricingSetup,inner=s.subject.definitionId!=="owner:1234"){sponsor(s);if(inner){nextPricingAction(s);must(chooseAction(s.engine,HUMAN,`promote:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));}nextPricingAction(s);return s;}
export function markCop(s:PricingSetup,id=s.host.id){s.engine["applyOps"](HUMAN,s.subject,[{op:"grantTrait",trait:"Psi Cop"}],[id]);}
export function alternative(s:PricingSetup){return s.engine["alternatePricingPlans"](HUMAN).find(plan=>plan.card.id===(s.subject.definitionId==="owner:1234"?s.subject.id:s.target.id));}
export function useAlternative(s:PricingSetup,payer=s.host.id){const plan=alternative(s);expect(plan).toBeDefined();must(chooseAction(s.engine,HUMAN,plan!.id));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,payer));}
export function snapshotPricing(s:PricingSetup){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of[HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function probePricing(definition:CardDefinition,peer?:CardDefinition){const s=pricingSetup(definition.id);
 if(definition.id!=="owner:1234"){
  enterPricing(s);expect(s.engine["race"](s.subject)).toBe("Neutral");s.subject.rotated=true;
  if(peer){const specimen=injectCard(s.engine,HUMAN,peer,"hand");const permission=s.engine["behavior"](s.subject)!.character!.disaffectedSponsorRace;const matches=peer.printedRace===permission;if(!matches)expect(s.engine["alternatePricingPlans"](HUMAN).some(p=>p.card.id===specimen.id)).toBe(false);else expect(s.engine["alternatePricingPlans"](HUMAN).some(p=>p.card.id===specimen.id)).toBe(s.engine["canSponsor"](s.seat,specimen));}
  const before=s.seat.appliedInfluence;useAlternative(s);expect(s.target.zone).toBe("support");expect(s.seat.appliedInfluence-before).toBe(8);expect(s.host.rotated).toBe(true);expect(s.subject.rotated).toBe(true);expect(s.target.alternatePrice).toBeUndefined();
 }else{enterPricing(s,false);markCop(s);useAlternative(s);expect(s.subject.zone).toBe("innerCircle");expect(s.seat.appliedInfluence).toBe(10);expect(s.host.rotated).toBe(true);if(peer){const target=injectCard(s.engine,HUMAN,peer,"support");target.suppressed=true;s.subject.rotated=false;const baseline=s.engine["promotionCost"](s.seat,target,s.host.id),discount=s.engine["promotionCost"](s.seat,target,s.subject.id);const corps=s.engine["effectiveBoldTraits"](target).some(trait=>/psi corps/i.test(trait));const cops=s.engine.state.factions.find(f=>f.seatId===HUMAN)!;const count=Object.values(s.engine.state.instances).filter(c=>c.controllerSeat===cops.seatId && c.zone==="innerCircle" && s.engine["effectiveBoldTraits"](c).some(trait=>/psi cop/i.test(trait))).length;expect(discount).toBe(Math.max(0,baseline-(corps?count:0)));}}
 snapshotPricing(s);return s;
}
export{HUMAN,NARN,must,play,chooseAction,injectCard};
