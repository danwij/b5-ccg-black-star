import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {currentAbility,hasCharacterTrait} from "../../engine-kernel/src/stats";
import {getBehavior} from "@b5/card-behaviors";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor} from "./power-basis-card-fixtures";
export const groupActivationBehaviors:Record<string,string>={"owner:598":"group.government-opposition","owner:631":"group.heralds-of-the-grey","owner:694":"group.influential-lords","owner:1000":"group.nightwatch-enforcers","owner:1267":"group.saboteurs"};
export const groupActivationIds=Object.keys(groupActivationBehaviors);
export function groupSetup(id:string,hand=false){
 const s=powerSetup(id,hand?"hand":"support");for(const [key,ref]of Object.entries(groupActivationBehaviors))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.seat.influenceRating=50;s.other.influenceRating=50;s.subject.faceDown=false;
 if(id==="owner:631")s.seat.race="Minbari";if(id==="owner:694")s.seat.race="Centauri";
 return s;
}
export function groupConflict(s:ReturnType<typeof groupSetup>){const c=conflictFor(s.engine,s.host.id);c.commitments=[];c.behaviorId="conflict.dip-win-inf-1";return c;}
export function activateGroup(s:ReturnType<typeof groupSetup>,choice?:string,target?:string){must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="activate-choice")must(play(s.engine,HUMAN,choice??s.engine.state.pending.options[0].id));if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,target??s.engine.state.pending.options[0].id));}
export function probeGroupActivation(id:string,peer?:CardDefinition){
 const s=groupSetup(id,true);
 must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));if(s.engine.state.pending?.resume.flow==="group-effect-race")must(play(s.engine,HUMAN,"Narn"));expect(s.subject.zone).toBe("support");expect(s.seat.appliedInfluence).toBe(s.definition.printedCost);
 if(id==="owner:598"){s.subject.chosenEffectRace="Narn";const def=s.catalog.get("owner:1267")!;const target=injectCard(s.engine,NARN,{...def,printedRace:"Narn"},"support");s.catalog.set(def.id,{...def,printedRace:"Narn"});activateGroup(s,undefined,target.id);expect(s.engine["hostTextBlanked"](target)).toBe(true);expect(s.seat.appliedInfluence).toBe(14);}
 if(id==="owner:631"){const fleet=injectCard(s.engine,HUMAN,s.catalog.get("owner:602")!,"support");activateGroup(s);if(s.engine.state.pending?.resume.flow==="activate-named-rotation")must(play(s.engine,HUMAN,fleet.id));expect(fleet.rotated).toBe(true);expect(s.subject.rotated).toBe(true);}
 if(id==="owner:694"){const c=groupConflict(s);activateGroup(s);s.engine["scoreConflict"](c);expect(c.support).toBe(5);expect(c.commitments).toHaveLength(0);}
 if(id==="owner:1000"){activateGroup(s);if(s.engine.state.pending?.resume.flow==="activate-own-tension-race")must(play(s.engine,HUMAN,"race:Narn"));must(play(s.engine,HUMAN,"delta:-2"));expect(s.seat.unrest).toBe(2);expect(s.subject.rotated).toBe(false);}
 if(id==="owner:1267"){const c=groupConflict(s);s.seat.unrest=3;activateGroup(s);s.engine["scoreConflict"](c);expect(c.opposition).toBe(9);expect(c.commitments).toHaveLength(0);}
 if(peer){
  const p=groupSetup(id),other=injectCard(p.engine,NARN,peer,"support");
  if(id==="owner:598"){p.subject.chosenEffectRace=peer.printedRace??"Narn";const activated=getBehavior(groupActivationBehaviors[id])!.group!.activated!;const legal=peer.primaryType==="group"&&Boolean(peer.printedRace)&&peer.printedCost!==null&&!peer.undefinedInfluenceCost&&peer.printedCost!<=50;expect(p.engine["activatedTargetLegal"](HUMAN,p.subject,activated,other)).toBe(legal);if(legal){p.engine["finishActivate"](HUMAN,p.subject.id,other.id);expect(p.seat.appliedInfluence).toBe(peer.printedCost);}}
  if(id==="owner:631"&&peer.primaryType==="character"){const before=currentAbility(p.engine.state,other,peer,"diplomacy",p.catalog);const fleet=injectCard(p.engine,HUMAN,p.catalog.get("owner:602")!,"support");activateGroup(p);if(p.engine.state.pending?.resume.flow==="activate-named-rotation")must(play(p.engine,HUMAN,fleet.id));const eligible=p.engine["race"](other)==="Minbari"&&!hasCharacterTrait(other,peer,"Grey Council Member",p.engine.state,p.catalog);expect(currentAbility(p.engine.state,other,peer,"diplomacy",p.catalog)).toBe(before+(eligible?1:0));}
  if(id==="owner:631"&&peer.primaryType==="fleet"){const activated=getBehavior(groupActivationBehaviors[id])!.group!.activated!;expect(p.engine["namedRotationCandidates"](HUMAN,p.subject,activated).some(c=>c.id===other.id)).toBe(false);}
  if((id==="owner:694"||id==="owner:1267")&&peer.primaryType==="conflict"){const c=groupConflict(p),behavior=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict;c.behaviorId=peer.behaviorRefsByRuleset["published-original-v1"];c.type=behavior?.conflictType??"diplomacy";c.multiSide=behavior?.multiSide??false;const activated=id==="owner:694"?getBehavior(groupActivationBehaviors[id])!.group!.activatedChoices![0]:getBehavior(groupActivationBehaviors[id])!.group!.activated!;if(p.engine["activatedTargetLegal"](HUMAN,p.subject,activated,undefined,c.id)){p.engine["finishActivate"](HUMAN,p.subject.id,c.id,undefined,undefined,activated,undefined,undefined,c.multiSide?{paid:0,role:"support",sideSeat:NARN}:undefined);expect(c.commitments).toHaveLength(0);}else expect(p.subject.rotated).toBe(false);}
 }
 return s;
}
export {HUMAN,NARN,must,play,chooseAction,injectCard};
