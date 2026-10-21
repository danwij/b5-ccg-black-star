import {expect} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import type {AbilityName,CardDefinition} from "@b5/rules-api";
import {factionStatSetup,statPeer} from "./faction-stat-fixtures";
import {HUMAN,NARN,must,play,factionOf} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
export const racialAttackIds=["owner:217","owner:662","owner:910","owner:972","owner:1039"];
export function racialAttackSetup(id:string,counterpart?:CardDefinition){
 const s=factionStatSetup(id),other=factionOf(s.engine,NARN);s.seat.race=id==="owner:1039"?"Human":s.definition.printedRace!;other.race=id==="owner:1039"?"Narn":s.seat.race;
 const ability:AbilityName=id==="owner:1039"?"military":getBehavior(s.definition.behaviorRefsByRuleset["published-original-v1"])!.character!.outsideAttackRace!.ability;
 let attacker=s.subject;
 if(id==="owner:1039"){
  attacker=statPeer(s,"Human","fleet",5,HUMAN);s.engine.state.relations.push({id:"race-war",kind:"war",parties:[HUMAN,NARN],duringCivilWar:false});must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));
 }else{must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));}
 const target=counterpart?injectCard(s.engine,NARN,counterpart,"support"):statPeer(s,other.race,id==="owner:1039"?"fleet":"character",20,NARN);
 attacker.marks={};target.marks={};s.engine.state.conflicts=[];
 return {...s,other,attacker,target,ability};
}
export type RacialSetup=ReturnType<typeof racialAttackSetup>;
export const racialOption=(s:RacialSetup)=>`attack:${s.attacker.id}:${s.target.id}:outside`;
export function probeRacialAttack(id:string,counterpart?:CardDefinition){
 const s=racialAttackSetup(id,counterpart),legal=s.engine["outsideAttackTargets"](s.attacker).some(target=>target.id===s.target.id);
 expect(s.seat.appliedInfluence).toBe(id==="owner:1039"?6:5);
 if(!legal){expect(chooseAction(s.engine,HUMAN,racialOption(s)).ok).toBe(false);return s;}
 must(chooseAction(s.engine,HUMAN,racialOption(s)));expect(s.attacker.rotated).toBe(true);expect(s.engine.state.conflicts).toEqual([]);
 if(!counterpart){expect(s.target.normalDamage).toBe(id==="owner:1039"?5:s.definition.printedAbilities[s.ability]);expect(s.attacker.neutralized).toBe(true);}
 return s;
}
export {HUMAN,NARN,must,play,factionOf,chooseAction,injectCard,statPeer};
