import {expect} from "vitest";
import {catalogMap} from "@b5/card-catalog";
import type {CardDefinition} from "@b5/rules-api";
import {factionStatSetup,statPeer} from "./faction-stat-fixtures";
import {HUMAN,NARN,must,play,factionOf} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
export const outsideAttackIds=["owner:472","owner:473","owner:474","owner:475","owner:732"];
export function outsideAttackSetup(id:string,counterpart?:CardDefinition){
 const s=factionStatSetup(id);s.seat.race=s.definition.printedRace==="Neutral"?"Human":s.definition.printedRace!;
 const other=factionOf(s.engine,NARN);other.race=s.seat.race==="Narn"?"Human":"Narn";
 must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));
 let attacker=s.subject,target=statPeer(s,other.race,"fleet",20,NARN),actor=HUMAN;
 if(id==="owner:732"){
  target=counterpart?injectCard(s.engine,HUMAN,counterpart,"support"):statPeer(s,s.seat.race,"fleet",20,HUMAN);
  must(chooseAction(s.engine,HUMAN,`lead:${s.subject.id}:${target.id}`));attacker=statPeer(s,other.race,"fleet",30,NARN);actor=NARN;
 }else if(counterpart)target=injectCard(s.engine,NARN,counterpart,"support");
 target.marks={};attacker.marks={};s.engine.state.conflicts=[];
 s.engine.state.tensions[`${s.seat.race}->${other.race}`]=5;
 return {...s,other,attacker,target,actor};
}
export type OutsideSetup=ReturnType<typeof outsideAttackSetup>;
export const outsideOption=(s:OutsideSetup)=>`attack:${s.attacker.id}:${s.target.id}:outside`;
export function probeOutsideAttack(id:string,counterpart?:CardDefinition){
 const s=outsideAttackSetup(id,counterpart),legal=s.engine["outsideAttackTargets"](s.attacker).some(target=>target.id===s.target.id);
 if(!legal){expect(chooseAction(s.engine,s.actor,outsideOption(s)).ok).toBe(false);expect(s.engine.state.conflicts).toEqual([]);return s;}
 must(chooseAction(s.engine,s.actor,outsideOption(s)));
 expect(s.attacker.rotated).toBe(true);expect(s.engine.state.conflicts).toEqual([]);
 expect(s.engine.state.participationHistory??[]).not.toEqual(expect.arrayContaining([expect.objectContaining({sourceId:s.attacker.id})]));
 if(!counterpart){if(id==="owner:732"){expect(s.attacker.normalDamage).toBe(25);expect(s.target.neutralized).toBe(true);}else{expect(s.target.normalDamage).toBe(s.definition.printedAbilities.military);expect(s.attacker.neutralized).toBe(true);}}
 return s;
}
export {HUMAN,NARN,must,play,factionOf,chooseAction,injectCard,catalogMap,statPeer};
