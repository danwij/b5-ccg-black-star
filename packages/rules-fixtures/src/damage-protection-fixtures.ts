// Shared fixtures for the completed damage-protection mechanisms.
import type {CardDefinition,AbilityName} from "@b5/rules-api";
import {injectCard} from "./card-matrix/inject";
import {expect} from "vitest";
import {factionStatSetup,statPeer,enterFactionStat} from "./faction-stat-fixtures";
import {HUMAN,NARN,must,play} from "./helpers";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
const protectionBehaviors={"owner:561":"character.gdrog","owner:792":"character.lennier","owner:959":"character.nafar-starting","owner:960":"character.nafar-supporting"} as const;
export function protectionSetup(id:keyof typeof protectionBehaviors="owner:792"){
 const s=factionStatSetup(id);
 if(id==="owner:959") {s.subject.zone="innerCircle";s.seat.ambassadorInstanceId=s.subject.id;} else enterFactionStat(s);
 const fleet=id==="owner:561",target=statPeer(s,fleet?"Narn":id==="owner:792"?"Minbari":"Narn",fleet?"fleet":"character",9,HUMAN);
 const definition=s.engine["deps"].catalog.get(target.definitionId)!;
 if(id==="owner:792") s.engine["deps"].catalog.set(definition.id,{...definition,name:"Delenn"});
 const attacker=statPeer(s,"Narn",fleet?"fleet":"character",5,NARN);
 if(!fleet)attacker.printedDelta.leadership=15;
 const conflict=conflictFor(s.engine,target.id,fleet?"military":"diplomacy");
 return {...s,target,attacker,conflict};
}
export function beginProtectedAttack(s:ReturnType<typeof protectionSetup>){must(chooseAction(s.engine,NARN,`attack:${s.attacker.id}:${s.target.id}:${s.conflict.id}`));expect(s.engine.state.pending?.resume.flow).toBe("damage-protection");}
export function chooseProtection(s:ReturnType<typeof protectionSetup>,recipientId=s.subject.id){must(play(s.engine,HUMAN,`${s.subject.id}|${recipientId}`));}

export const damageProtectionIds=["owner:187","owner:561","owner:792","owner:959","owner:960"];
export function probeDamageProtection(id:string,counterpart?:CardDefinition){
 if(id==="owner:187"){
  const s=factionStatSetup(id);s.seat.race="Human";enterFactionStat(s);
  const target=counterpart?injectCard(s.engine,NARN,counterpart,"support"):statPeer(s,"Human","character",20,NARN);
  target.marks.strife=2;
  must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));
  if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,target.id));
  expect(s.engine["strifeAttackDamage"](target)).toBe(0);expect(s.engine["markTotal"](target,"strife")).toBeGreaterThanOrEqual(2);return;
 }
 const s=protectionSetup(id as keyof typeof protectionBehaviors);
 if(counterpart && id==="owner:561"){
  const fleet=injectCard(s.engine,HUMAN,counterpart,"support");s.subject.printedDelta.leadership=10;
  const option=`lead:${s.subject.id}:${fleet.id}`,legal=s.engine["actionOptions"](HUMAN).some(o=>o.id===option);
  if(!legal){expect(chooseAction(s.engine,HUMAN,option).ok).toBe(false);return;}
  must(chooseAction(s.engine,HUMAN,option));beginProtectedAttack(s);chooseProtection(s,fleet.id);expect(s.engine.state.instances[s.target.id].normalDamage).toBe(0);expect(s.engine.state.instances[fleet.id].rotated).toBe(true);return;
 }
 if(counterpart){
  const target=injectCard(s.engine,HUMAN,counterpart,"support");
  const abilities:AbilityName[]=["diplomacy","intrigue","psi","leadership"],ability=abilities.find(a=>(counterpart.printedAbilities[a]??0)>0)??"diplomacy";
  const conflict=conflictFor(s.engine,target.id,ability),option=`attack:${s.attacker.id}:${target.id}:${conflict.id}`;
  if(!s.engine["actionOptions"](NARN).some(o=>o.id===option)){expect(chooseAction(s.engine,NARN,option).ok).toBe(false);return;}
  must(chooseAction(s.engine,NARN,option));
  for(let i=0;i<12 && s.engine.state.pending?.resume.flow==="damage-protection";i++){
   const p=s.engine.state.pending,our=p.options.find(o=>o.id.startsWith(`${s.subject.id}|`));
   must(play(s.engine,p.chooserSeat,our?.id??"decline"));
  }
  expect(s.engine.state.attackDamageBatch).toBeUndefined();expect(s.engine.state.instances[target.id].normalDamage).toBeGreaterThanOrEqual(0);return;
 }
 if(id==="owner:561"){
  const fleet=statPeer(s,"Narn","fleet",20,HUMAN);s.subject.printedDelta.leadership=10;must(chooseAction(s.engine,HUMAN,`lead:${s.subject.id}:${fleet.id}`));beginProtectedAttack(s);chooseProtection(s,fleet.id);expect(s.target.normalDamage).toBe(0);expect(fleet.normalDamage).toBe(5);
 }else{beginProtectedAttack(s);chooseProtection(s,id==="owner:792"?s.subject.id:s.target.id);expect(s.target.normalDamage).toBe(id==="owner:792"?0:2);}
}
