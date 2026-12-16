import {catalogMap,OWNER_POOL} from "@b5/card-catalog";
import {injectCard} from "./card-matrix/inject";
import {expect} from "vitest";
import {factionStatSetup,statPeer} from "./faction-stat-fixtures";
import {HUMAN,NARN,must,play} from "./helpers";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {currentAbility} from "@b5/engine-kernel";
export const fleetActivationBehaviors:Record<string,string>={"owner:140":"enhancement.black-omega-squadron","owner:519":"enhancement.first-squadron","owner:1290":"enhancement.second-squadron","owner:1232":"enhancement.repeating-lasers","owner:1494":"enhancement.the-katai"};
export const fleetActivationIds=Object.keys(fleetActivationBehaviors);
export function activationSetup(id="owner:1494",options:{hostName?:string;influence?:number}={}){
 const s=factionStatSetup(id);s.seat.race="Human";s.sponsor.marks.conspiracy=10;
 s.definition={...s.definition,behaviorRefsByRuleset:{"published-original-v1":fleetActivationBehaviors[id]},coverageByRuleset:{"published-original-v1":"enabled"}};s.engine["deps"].catalog.set(id,s.definition);
 const fleet=statPeer(s,s.definition.raceRestricted?s.definition.printedRace!:"Human","fleet",10,HUMAN),enemy=statPeer(s,"Narn","fleet",20,NARN);
 if(options.hostName){const def=s.engine["def"](fleet);s.engine["deps"].catalog.set(def.id,{...def,name:options.hostName});}
 if(options.influence!==undefined)s.seat.influenceRating=options.influence;
 must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));
 for(let n=0;n<5;n++){const pending=s.engine.state.pending;if(pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));else if(["attach-enhancement","sponsor-enhancement-host"].includes(String(pending?.resume.flow)))must(play(s.engine,HUMAN,fleet.id));else break;}
 expect(s.subject.attachedTo).toBe(fleet.id);return {...s,fleet,enemy};
}
export function fleetMilitary(s:ReturnType<typeof activationSetup>){return currentAbility(s.engine.state,s.engine.state.instances[s.fleet.id],s.engine["def"](s.fleet),"military",s.engine["deps"].catalog);}
export function fleetAttack(s:ReturnType<typeof activationSetup>){const conflict=conflictFor(s.engine,s.enemy.id,"military");must(chooseAction(s.engine,HUMAN,`attack:${s.fleet.id}:${s.enemy.id}:${conflict.id}`));return conflict;}
export function activate(s:ReturnType<typeof activationSetup>,target?:string){const result=chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`);if(result.ok && s.engine.state.pending?.resume.flow==="activate-target" && target)return play(s.engine,HUMAN,target);return result;}

export function probeFleetActivation(id:string,counterpart?:import("@b5/rules-api").CardDefinition){
 const s=activationSetup(id);expect(s.engine["enhancementAttachmentLegal"](s.subject,s.sponsor)).toBe(false);
 if(id==="owner:1494"){s.fleet.rotated=true;const paid=s.seat.appliedInfluence;must(activate(s));expect(s.fleet.rotated).toBe(false);expect(s.seat.appliedInfluence).toBe(paid+5);}
 if(id==="owner:1232"){s.enemy.printedDelta.military=-19;const conflict=fleetAttack(s);must(activate(s));expect(s.fleet.rotated).toBe(false);expect(conflict.commitments.some(entry=>entry.instanceId===s.fleet.id)).toBe(false);}
 if(id==="owner:140"){expect(fleetMilitary(s)).toBe(11);must(activate(s));expect(fleetMilitary(s)).toBe(10);expect(s.engine["resist"](s.fleet,5)).toBe(3);}
 if(id==="owner:519" || id==="owner:1290"){
  const conflict=conflictFor(s.engine,s.enemy.id,"military");
  const location=id==="owner:1290"?injectCard(s.engine,NARN,OWNER_POOL.find(c=>c.primaryType==="location" && c.coverageByRuleset["published-original-v1"]==="enabled")!,"support"):undefined;
  if(location){location.printedDelta.military=20;conflict.targetLocationId=location.id;}
  must(chooseAction(s.engine,HUMAN,`support:${s.fleet.id}:${conflict.id}`));must(activate(s,location?.id??s.enemy.id));expect((location??s.enemy).normalDamage).toBe(location?3:1);
 }
 if(counterpart){const peer=injectCard(s.engine,HUMAN,counterpart,"support");expect(s.engine["enhancementAttachmentLegal"](s.subject,peer)).toBe(counterpart.primaryType==="fleet");}
 expect(s.seat.influenceRating).toBeGreaterThanOrEqual(0);expect(s.seat.appliedInfluence).toBeGreaterThanOrEqual(0);expect(s.subject.definitionId).toBe(id);
 return s;
}
