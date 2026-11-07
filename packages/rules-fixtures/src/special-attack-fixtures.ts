import {expect} from "vitest";
import {currentAbility} from "@b5/engine-kernel";
import type {CardDefinition,AbilityName} from "@b5/rules-api";
import {factionStatSetup,enterFactionStat,statPeer} from "./faction-stat-fixtures";
import {HUMAN,NARN,must,play,factionOf} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
export const specialAttackIds=["owner:151","owner:614","owner:779","owner:836","owner:1568"];
export function specialSetup(id:string,counterpart?:CardDefinition){
 const s=factionStatSetup(id);if(id==="owner:151" || id==="owner:779"){s.seat.psiCorps=true;s.sponsor.marks.conspiracy=3;}
 enterFactionStat(s);s.subject.marks={};s.seat.appliedInfluence=0;
 let attacker=s.subject;
 if(id==="owner:779"){
  attacker=statPeer(s,"Human","character",8,HUMAN);
  must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));must(play(s.engine,HUMAN,attacker.id));
 }
 const target=counterpart?injectCard(s.engine,NARN,counterpart,"support"):statPeer(s,"Human","character",20,NARN);
 target.marks={doom:1};s.engine.state.conflicts=[];
 return {...s,attacker,target,other:factionOf(s.engine,NARN)};
}
export type SpecialSetup=ReturnType<typeof specialSetup>;
export const specialOption=(s:SpecialSetup)=>`attack:${s.attacker.id}:${s.target.id}:special`;
export function specialUse(s:SpecialSetup){
 const result=chooseAction(s.engine,HUMAN,specialOption(s));
 if(result.ok && s.engine.state.pending?.resume.flow==="special-attack-ability"){
  const ability=s.engine.state.pending.options.find(o=>s.engine["abilityUseSources"](s.attacker,o.id as AbilityName).length>0)!.id;
  must(play(s.engine,NARN,ability));
 }
 return result;
}
export function probeSpecialAttack(id:string,counterpart?:CardDefinition){
 const s=specialSetup(id,counterpart),legal=s.engine["outsideAttackTargets"](s.attacker,true).some(t=>t.id===s.target.id);
 const ability=s.engine["outsideAttackAbility"](s.attacker,s.target,true),before=ability?currentAbility(s.engine.state,s.attacker,s.engine["deps"].catalog.get(s.attacker.definitionId)!,ability,s.engine["deps"].catalog):0;
 if(!legal){expect(specialUse(s).ok).toBe(false);return s;}
 must(specialUse(s));expect(s.engine.state.conflicts).toEqual([]);expect(s.attacker.rotated).toBe(true);
 expect(s.seat.appliedInfluence).toBe(id==="owner:151"?5:id==="owner:1568"?8:0);
 if(id==="owner:779"||id==="owner:836")expect(s.attacker.zone).toBe("discard");
 if(!counterpart)expect(s.target.normalDamage).toBe(before+2*s.engine["markTotal"](s.attacker,"strife"));
 return s;
}
export {HUMAN,NARN,must,play,chooseAction,statPeer,injectCard};
