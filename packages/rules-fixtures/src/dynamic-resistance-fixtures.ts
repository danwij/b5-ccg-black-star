import {expect} from "vitest";
import {catalogMap} from "@b5/card-catalog";
import type {CardDefinition,AbilityName} from "@b5/rules-api";
import {factionStatSetup,enterFactionStat,statPeer} from "./faction-stat-fixtures";
import {HUMAN,NARN,factionOf,must,play} from "./helpers";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
export const dynamicResistanceIds=["owner:310","owner:437","owner:584","owner:773","owner:1538"];
export function resistanceSetup(id:string){
 const s=factionStatSetup(id),other=factionOf(s.engine,NARN);other.influenceRating=50;other.appliedInfluence=0;if(id==="owner:773")other.race="Human";
 let host=s.subject;
 if(id==="owner:773"){
  const old=injectCard(s.engine,HUMAN,catalogMap().get("owner:964")!,"support");old.marks={destiny:1};
  must(chooseAction(s.engine,HUMAN,`replace:${old.id}:${s.subject.id}`));
 }else if(id==="owner:1538"){
  host=statPeer(s,"Human","character",20,HUMAN);must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));
  for(let n=0;n<5;n++){const p=s.engine.state.pending;if(p?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));else if(p?.resume.flow==="attach-enhancement")must(play(s.engine,HUMAN,host.id));else break;}
 }else if(id!=="owner:310"){
  if(id==="owner:437"){s.seat.psiCorps=true;s.sponsor.marks.conspiracy=5;}
  enterFactionStat(s);
 }
 if(id==="owner:584"){host=statPeer(s,"Narn","fleet",20,HUMAN);s.subject.marks={strife:2};must(chooseAction(s.engine,HUMAN,`lead:${s.subject.id}:${host.id}`));}
 if(id==="owner:437"){const leader=statPeer(s,"Human","character",2,HUMAN);leader.marks={conspiracy:3};must(chooseAction(s.engine,HUMAN,`lead:${leader.id}:${host.id}`));}
 if(id==="owner:310")host=statPeer(s,"Human","character",20,HUMAN);
 const type:AbilityName=s.engine["deps"].catalog.get(host.definitionId)!.primaryType==="fleet"?"military":"intrigue";
 const conflict=conflictFor(s.engine,host.id,type);conflict.initiatorSeat=NARN;other.unrest=3;
 if(id==="owner:1538")conflict.behaviorId="conflict.babylon-4";
 if(id==="owner:310"){must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,conflict.id));}
 const attacker=statPeer(s,"Narn",type==="military"?"fleet":"character",5,NARN);attacker.marks={};
 return {...s,other,host,conflict,attacker,type};
}
export type ResistanceSetup=ReturnType<typeof resistanceSetup>;
export const resistanceAttack=(s:ResistanceSetup)=>`attack:${s.attacker.id}:${s.host.id}:${s.conflict.id}`;
export function probeDynamicResistance(id:string,counterpart?:CardDefinition){
 const s=resistanceSetup(id);
 if(counterpart){
  const peer=injectCard(s.engine,HUMAN,counterpart,"support");
  if(id==="owner:310"){
    if(counterpart.primaryType==="conflict"){s.conflict.cardInstanceId=peer.id;expect(s.engine["dangerousGameBonus"](s.host,s.conflict)).toBe(2);return s;}
    s.conflict.type=counterpart.primaryType==="fleet"?"military":"intrigue";
    const option=`oppose:${peer.id}:${s.conflict.id}`,legal=s.engine["actionOptions"](HUMAN).some(o=>o.id===option);
    if(!legal){expect(chooseAction(s.engine,HUMAN,option).ok).toBe(false);return s;}
    must(chooseAction(s.engine,HUMAN,option));
    if(s.engine.state.pending?.resume.flow==="participation-ability")must(play(s.engine,HUMAN,s.engine.state.pending.options[0].id));
    const commitment=s.conflict.commitments.find(c=>c.instanceId===peer.id && c.role==="oppose")!;
    expect(commitment).toBeDefined();const policies=s.engine.state.conflictPolicies;s.engine.state.conflictPolicies=[];const before=s.engine["contribution"](commitment,s.conflict);s.engine.state.conflictPolicies=policies;expect(s.engine["contribution"](commitment,s.conflict)).toBe(before+2);return s;
  }
  if(id==="owner:584" && counterpart.primaryType==="fleet"){
    s.subject.rotated=false;const option=`lead:${s.subject.id}:${peer.id}`,legal=s.engine["actionOptions"](HUMAN).some(o=>o.id===option);
    if(!legal){expect(chooseAction(s.engine,HUMAN,option).ok).toBe(false);return s;}
    must(chooseAction(s.engine,HUMAN,option));expect(s.engine["ledFleetAttackDamageResist"](peer)).toBe(s.engine["markTotal"](s.subject,"strife"));return s;
  }
  if(id==="owner:584"||id==="owner:773"){expect(s.engine["canNamedReplace"](peer,s.subject)).toBe(counterpart.primaryType==="character" && (id==="owner:584"?counterpart.name==="Na'Kal":counterpart.name==="Na'Toth"));return s;}
  if(id==="owner:437" && counterpart.primaryType==="character"){expect(s.engine["fleetLeaderAllowed"](peer,s.host)).toBe(s.engine["deps"].catalog.get(peer.definitionId)!.printedAbilities.psi!==undefined && (s.engine["deps"].catalog.get(peer.definitionId)!.printedAbilities.psi??0)>0);return s;}
  if(id==="owner:1538" && counterpart.primaryType==="enhancement"){
    const before=s.engine["dynamicAttackResistance"](s.host,true),host=statPeer(s,"Human","fleet",20,HUMAN);peer.attachedTo=host.id;
    expect(s.engine["dynamicAttackResistance"](s.host,true)).toBe(before+(counterpart.identityKey===s.definition.identityKey?1:0));return s;
  }
  if(id==="owner:1538" && counterpart.primaryType==="conflict"){
    s.conflict.behaviorId=counterpart.behaviorRefsByRuleset["published-original-v1"]??"";s.conflict.cardInstanceId=peer.id;
    const qualifies=counterpart.name.toLowerCase()==="babylon 4" || (counterpart.effectiveTextByRuleset["published-original-v1"]??counterpart.printedText).toLowerCase().includes("babylon 4 conflict");
    expect(s.engine["dynamicAttackResistance"](s.host,true)).toBe(qualifies?1:0);return s;
  }
  if(id==="owner:1538"){expect(s.engine["enhancementAttachmentLegal"](s.subject,peer)).toBe(["character","fleet"].includes(counterpart.primaryType));return s;}
 }
 const expected=s.engine["resist"](s.host,5,s.type,false,s.attacker,true);
 expect(expected).toBe(id==="owner:310"?3:id==="owner:437"?2:id==="owner:584"?Math.max(0,5-s.engine["markTotal"](s.subject,"strife")):id==="owner:773"?3:4);
 const before=s.host.normalDamage;must(chooseAction(s.engine,NARN,resistanceAttack(s)));
 if(!s.host.neutralized)expect(s.host.normalDamage).toBe(before+expected);
 return s;
}
export {HUMAN,NARN,must,play,chooseAction,conflictFor,statPeer,injectCard};
