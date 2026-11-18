import {expect} from "vitest";
import {bodyAttachmentCounterpart,expectBodyAttachment} from "./body-attachment-counterpart";
import {currentAbility,hasCharacterTrait} from "../../engine-kernel/src/stats";
import {Engine} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,injectCard,must,play,command,chooseAction,conflictFor} from "./power-basis-card-fixtures";
export const successionRefs:Record<string,string>={"owner:1134":"character.prime-minister-refa","owner:67":"character.alyt-neroon","owner:103":"character.attache-cotto","owner:194":"character.captain-ivanova","owner:200":"character.captain-sinclair"};
export const successionIds=Object.keys(successionRefs);
const priorIds:Record<string,string>={"owner:1134":"owner:826","owner:67":"owner:982","owner:103":"owner:1625","owner:194":"owner:251","owner:200":"owner:731"};
export function successionSetup(id="owner:1134"){
 const s=powerSetup(id,"hand");for(const [key,ref]of Object.entries(successionRefs))s.catalog.set(key,{...s.catalog.get(key)!,...(key==="owner:200"?{undefinedInfluenceCost:true}:{}),behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.seat.influenceRating=50;s.other.influenceRating=30;s.subject.marks={};
 const prior=injectCard(s.engine,HUMAN,s.catalog.get(priorIds[id])!,"innerCircle");prior.marks={};
 if(id==="owner:1134"||id==="owner:67"){s.host.zone="support";s.seat.ambassadorInstanceId=prior.id;s.seat.race=id==="owner:1134"?"Centauri":"Minbari";s.seat.homeFaction=true;}
 if(id==="owner:103"){s.seat.race="Centauri";s.catalog.set(s.host.definitionId,{...s.catalog.get(s.host.definitionId)!,printedRace:"Centauri"});}
 return {...s,get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!;},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!;},get subject(){return s.engine.state.instances[s.subject.id];},get prior(){return s.engine.state.instances[prior.id];},get host(){return s.engine.state.instances[s.host.id];}};
}
export function replaceSuccession(s:ReturnType<typeof successionSetup>){must(chooseAction(s.engine,HUMAN,`replace:${s.prior.id}:${s.subject.id}`));}
export function probeSuccession(definition:CardDefinition,peer?:CardDefinition){
 const s=successionSetup(definition.id),attachment=peer&&["enhancement","aftermath","contingency"].includes(peer.primaryType)?bodyAttachmentCounterpart(s.engine,HUMAN,peer,s.prior):undefined;

 // Native attachment entry keeps printed marks on its definition, not in native counters.
 if(peer?.id==="owner:1229" && attachment){expect(peer.printedMarks.destiny).toBe(1);attachment.marks={};}
 s.prior.marks.destiny=2;const cost=s.engine["replacementInfluenceCost"](s.prior,s.subject);replaceSuccession(s);
 expect(s.subject.lastEntryMethod).toBe("replace");expect(s.prior.zone).toBe("removed");expect(s.seat.appliedInfluence).toBe(cost);expect(s.engine["markTotal"](s.subject,"destiny")).toBeGreaterThanOrEqual(2);
 if(attachment){expectBodyAttachment(s.engine.state.instances[attachment.id],s.subject);}
 if(definition.id==="owner:1134"){expect(s.engine["markTotal"](s.subject,"destiny")).toBe(peer?.id==="owner:1229"?5:4);expect(s.seat.ambassadorInstanceId).toBe(s.subject.id);}
 if(definition.id==="owner:67")expect(s.seat.ambassadorInstanceId).toBe(s.subject.id);
 if(definition.id==="owner:103"){must(chooseAction(s.engine,HUMAN,`assist:${s.subject.id}:abilities`));expect(s.subject.rotated).toBe(true);}
 if(definition.id==="owner:194"){const c=conflictFor(s.engine,s.host.id);c.war=true;c.won=true;const before=s.seat.influenceRating;s.seat.unrest=2;s.engine["applyCharacterOutcomeRewards"](c);expect(s.seat.influenceRating).toBe(before+1);expect(s.seat.unrest).toBe(1);}
 if(definition.id==="owner:200"){const c=conflictFor(s.engine,s.host.id);c.targetFactionSeat=NARN;c.status="initiated";c.commitments=[];must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,c.id));expect(c.strengthAdjustments?.at(-1)?.amount).toBe(s.engine["effectiveBabylonInfluence"]());expect(c.commitments).toHaveLength(0);}
 if(peer && ["character","fleet"].includes(peer.primaryType)){
  const target=injectCard(s.engine,HUMAN,peer,"hand");target.marks={};
  if(definition.id==="owner:1134" || definition.id==="owner:67"){
   s.subject.suppressed=false;const discounted=s.engine["factionCostDelta"](s.seat,peer,false,peer.printedRace,target);s.subject.suppressed=true;const full=s.engine["factionCostDelta"](s.seat,peer,false,peer.printedRace,target);s.subject.suppressed=false;
   const matches=definition.id==="owner:1134"?peer.primaryType==="character" && ["Lord","Lady","Minister"].some(t=>hasCharacterTrait(target,peer,t,s.engine.state,s.catalog)):(peer.primaryType==="fleet" && peer.printedRace==="Minbari")||(peer.primaryType==="character" && peer.boldTraits.some(t=>t.includes("Warrior Caste")));
   expect(full-discounted).toBe(matches?(definition.id==="owner:1134"?s.engine["markTotal"](s.subject,"destiny"):1):0);
  }else if(definition.id==="owner:103" && peer.primaryType==="character"){
   target.zone="innerCircle";s.seat.ambassadorInstanceId=target.id;s.subject.rotated=false;const before=currentAbility(s.engine.state,target,peer,"intrigue",s.catalog);must(chooseAction(s.engine,HUMAN,`assist:${s.subject.id}:abilities`));expect(currentAbility(s.engine.state,s.engine.state.instances[target.id],peer,"intrigue",s.catalog)).toBe(before+2);
  }else if(definition.id==="owner:194" && peer.primaryType==="character"){
   target.zone="innerCircle";s.seat.ambassadorInstanceId=target.id;s.engine["reconcileAmbassadorCharacterRequirements"]();expect(s.subject.zone).toBe(s.engine["race"](target)==="Human"?"innerCircle":"discard");
  }else if(definition.id==="owner:200" && peer.primaryType==="character"){
   expect(s.engine["dynamicAttackResistance"](s.subject,true,target)).toBe(s.engine["markTotal"](s.subject,"destiny")+s.engine["markTotal"](s.subject,"vorlon"));
  }
 }
 if(peer?.primaryType==="conflict"){
  const card=injectCard(s.engine,HUMAN,peer,"support"),c=conflictFor(s.engine,s.host.id);c.cardInstanceId=card.id;c.behaviorId=peer.behaviorRefsByRuleset["published-original-v1"]??null;c.type=s.engine["behavior"](card)?.conflict?.conflictType??"diplomacy";c.war=Boolean(s.engine["behavior"](card)?.conflict?.war);c.won=true;c.targetFactionSeat=NARN;c.commitments=[];
  if(definition.id==="owner:194"){const before=s.seat.influenceRating;s.engine["applyCharacterOutcomeRewards"](c);expect(s.seat.influenceRating-before).toBe(c.war?1:0);}
  if(definition.id==="owner:200"){s.subject.rotated=false;must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,c.id));expect(c.strengthAdjustments?.at(-1)?.amount).toBe(s.engine["effectiveBabylonInfluence"]());expect(c.commitments).toHaveLength(0);}
 }
 const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const actor of [HUMAN,NARN,"spectator"])expect(restored.project(actor)).toEqual(s.engine.project(actor));return s;
}
export {HUMAN,NARN,injectCard,must,play,command,chooseAction,conflictFor};
