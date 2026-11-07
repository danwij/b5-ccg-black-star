import {expect} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import {currentAbility} from "@b5/engine-kernel";
import type {AbilityName,CardDefinition,CommandResult} from "@b5/rules-api";
import {factionStatSetup,statPeer} from "./faction-stat-fixtures";
import {HUMAN,NARN,must,play,factionOf} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
export const abilityStateIds=["owner:363","owner:768","owner:1485","owner:293","owner:1119"];
export function abilityStateSetup(id:string,counterpart?:CardDefinition){
 const s=factionStatSetup(id),other=factionOf(s.engine,NARN),leaderSample=id==="owner:1485"&&counterpart?.primaryType==="character";
 const host=counterpart&&!leaderSample?injectCard(s.engine,HUMAN,counterpart,"support"):statPeer(s,"Human",id==="owner:1485"?"fleet":"character",10,HUMAN);
 const leader=leaderSample?injectCard(s.engine,HUMAN,counterpart!,"support"):undefined;
 const unledMilitary=currentAbility(s.engine.state,host,s.engine["deps"].catalog.get(host.definitionId)!,"military",s.engine["deps"].catalog);
 if(leader){const option=`lead:${leader.id}:${host.id}`,leadership=currentAbility(s.engine.state,leader,counterpart!,"leadership",s.engine["deps"].catalog);expect(s.engine["actionOptions"](HUMAN).some(o=>o.id===option)).toBe(leadership>0);if(leadership>0)must(chooseAction(s.engine,HUMAN,option));}
 host.marks={};if(s.definition.primaryType==="event"){statPeer(s,"Human","character",3,NARN);statPeer(s,"Human","character",3,NARN);}return {...s,other,host,leader,unledMilitary};
}
export type AbilityStateSetup=ReturnType<typeof abilityStateSetup>;
export const abilityValue=(s:AbilityStateSetup,ability:AbilityName)=>currentAbility(s.engine.state,s.engine.state.instances[s.host.id],s.engine["deps"].catalog.get(s.host.definitionId)!,ability,s.engine["deps"].catalog);
export function enterAbilityState(s:AbilityStateSetup):CommandResult {
 let result=chooseAction(s.engine,HUMAN,`${s.definition.primaryType==="event"?"play":"sponsor"}:${s.subject.id}`);
 if(!result.ok)return result;
 for(let n=0;n<8;n++){
  const p=s.engine.state.pending;if(!p || p.resume.flow==="action")break;
  const option=p.resume.flow==="sponsor-pick"?s.sponsor.id:s.host.id;
  result=play(s.engine,p.chooserSeat,option);if(!result.ok)return result;
 }
 return result;
}
export function probeAbilityState(id:string,counterpart?:CardDefinition){
 const s=abilityStateSetup(id,counterpart),ability:AbilityName=id==="owner:1485"?"military":id==="owner:363"||id==="owner:1119"?"diplomacy":"intrigue",before=abilityValue(s,ability),spec=getBehavior(s.definition.behaviorRefsByRuleset["published-original-v1"])?.enhancement?.initiativeAbilitySnapshot,from=spec?abilityValue(s,spec.from):0;
 const result=enterAbilityState(s);
 if(s.definition.primaryType==="event" && id!=="owner:1485" && before<=1){expect(result.ok).toBe(false);return s;}
 must(result);const discount=s.definition.primaryType==="enhancement"?(getBehavior(s.engine["def"](s.host).behaviorRefsByRuleset["published-original-v1"])?.character?.enhancementOnSelfDiscount??0):0;expect(s.seat.appliedInfluence).toBe(Math.max(0,s.definition.printedCost!-discount));
 if(spec){expect(s.subject.hostAbilitySnapshot).toEqual({hostGeneration:s.host.entryGeneration,amount:Math.ceil(from/2)});expect(abilityValue(s,ability)).toBe(before+Math.ceil(from/2));}
 else {const printed=(s.engine["deps"].catalog.get(s.host.definitionId)!.printedAbilities.military??0);expect(abilityValue(s,ability)).toBe(id==="owner:1485"?Math.max(0,s.unledMilitary-Math.min(5,printed)):1);}
 return s;
}
export {HUMAN,NARN,must,play,factionOf,chooseAction,injectCard,statPeer};
