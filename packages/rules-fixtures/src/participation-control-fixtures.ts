import {expect} from "vitest";
import type {CardDefinition,AbilityName,CommandResult} from "@b5/rules-api";
import {factionStatSetup,statPeer,enterFactionStat} from "./faction-stat-fixtures";
import {HUMAN,NARN,must,play,factionOf} from "./helpers";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
export const controlBehaviors:Record<string,string>={"owner:469":"event.exhaustion","owner:702":"enhancement.internal-disruptions","owner:901":"character.milashi-voktal","owner:980":"event.negotiation-deadline","owner:1029":"event.obey"};
export const controlIds=Object.keys(controlBehaviors);
export function controlSetup(id="owner:469"){
 const s=factionStatSetup(id);s.definition={...s.definition,behaviorRefsByRuleset:{"published-original-v1":controlBehaviors[id]},coverageByRuleset:{"published-original-v1":"enabled"}};s.engine["deps"].catalog.set(id,s.definition);
 const host=statPeer(s,"Human","character",6,HUMAN),enemy=statPeer(s,"Narn","character",8,NARN),fleet=statPeer(s,"Human","fleet",10,HUMAN);
 const conflict=conflictFor(s.engine,enemy.id,"diplomacy");conflict.targetCardId=host.id;conflict.targetCardGeneration=host.entryGeneration;
 if(id==="owner:901" || id==="owner:702")enterFactionStat(s);
 return {...s,host,enemy,fleet,conflict,other:factionOf(s.engine,NARN),catalog:s.engine["deps"].catalog};
}
export type ControlSetup=ReturnType<typeof controlSetup>;
export function controlPlay(s:ControlSetup,target=s.host,conflict=s.conflict,payer=s.host):CommandResult{
 let result=chooseAction(s.engine,HUMAN,`play:${s.subject.id}`);if(!result.ok)return result;
 for(let n=0;n<8;n++){const p=s.engine.state.pending;if(!p || p.resume.flow==="action")break;let option=target.id;
  if(p.resume.flow==="event-rotation-cost")option=payer.id;
  else if(p.resume.flow==="event-target-conflict" || (p.resume.flow==="target" && s.definition.primaryType==="event" && s.definition.id==="owner:980"))option=conflict.id;
  result=play(s.engine,p.chooserSeat,option);if(!result.ok)return result;
 }
 return result;
}
export function activateMilashi(s:ControlSetup,target=s.enemy){let result=chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`);if(result.ok && s.engine.state.pending?.resume.flow==="activate-target")result=play(s.engine,HUMAN,target.id);return result;}
export const contribution=(s:ControlSetup,card=s.enemy)=>s.engine["contribution"](s.conflict.commitments.find(entry=>entry.instanceId===card.id)!,s.conflict);
export function probeParticipationControl(id:string,counterpart?:CardDefinition){
 const s=controlSetup(id);
 if(id==="owner:469"){must(chooseAction(s.engine,HUMAN,`support:${s.host.id}:${s.conflict.id}`));must(controlPlay(s));expect(s.conflict.commitments.some(e=>e.instanceId===s.host.id)).toBe(false);expect(s.host.rotated).toBe(true);}
 if(id==="owner:702"){s.seat.unrest=4;const a=statPeer(s,"Human","character",3,HUMAN),b=statPeer(s,"Human","character",3,HUMAN);for(const card of [s.host,a,b])must(chooseAction(s.engine,HUMAN,`support:${card.id}:${s.conflict.id}`));const fourth=statPeer(s,"Human","character",3,HUMAN);expect(chooseAction(s.engine,HUMAN,`support:${fourth.id}:${s.conflict.id}`).ok).toBe(false);}
 if(id==="owner:901"){must(activateMilashi(s));expect(contribution(s)).toBe(8);s.engine.state.phase="resolution";expect(contribution(s)).toBe(0);expect(s.conflict.commitments.some(e=>e.instanceId===s.subject.id)).toBe(false);expect(s.conflict.commitments.some(e=>e.instanceId===s.enemy.id)).toBe(true);}
 if(id==="owner:980"){must(controlPlay(s));expect(contribution(s)).toBe(8);must(chooseAction(s.engine,NARN,"pass"));expect(contribution(s)).toBe(8);must(chooseAction(s.engine,HUMAN,`lead:${s.host.id}:${s.fleet.id}`));expect(contribution(s)).toBe(0);}
 if(id==="owner:1029"){must(controlPlay(s));expect(s.host.rotated).toBe(true);s.host.rotated=false;expect(chooseAction(s.engine,HUMAN,`support:${s.host.id}:${s.conflict.id}`).ok).toBe(false);expect(s.enemy.normalDamage).toBe(0);}
 if(counterpart){const peer=injectCard(s.engine,HUMAN,counterpart,"support");
  if(id==="owner:901")expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,s.engine["behavior"](s.subject)!.character!.activated!,peer)).toBe(false);
  if(id==="owner:1029")expect(s.engine["eventAdditionalTargetLegal"](HUMAN,s.engine["behavior"](s.subject)!.event!,peer)).toBe(false);
  if(id==="owner:469"){const extra={instanceId:peer.id,entryGeneration:peer.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support" as const,sourceAbility:"diplomacy" as const,asAbility:"diplomacy" as const};s.conflict.commitments.push(extra);const receipt=s.engine.state.operations.find(op=>op.kind==="participationWithdrawal")!;s.engine["reverseBenefit"](receipt);expect(s.conflict.commitments.some(entry=>entry===extra)).toBe(true);expect(s.conflict.commitments.filter(entry=>entry.instanceId===s.host.id)).toHaveLength(1);}
  if(id==="owner:980")expect(s.engine["abilityUseAllowed"](peer,"diplomacy","support",s.conflict)).toBe(false);
  if(id==="owner:702")expect(s.engine["participationTextAllows"](peer,s.conflict)).toBe(false);
 }
 return s;
}
export {HUMAN,NARN,must,play,chooseAction,statPeer,conflictFor,injectCard};
