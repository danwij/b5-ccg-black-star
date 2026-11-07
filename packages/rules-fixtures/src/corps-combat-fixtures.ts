import {getBehavior} from "@b5/card-behaviors";
import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {factionStatSetup,statPeer,enterFactionStat} from "./faction-stat-fixtures";
import {HUMAN,NARN,must,play,factionOf} from "./helpers";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
import {effectiveInfluenceRating,characterMarkCount,currentAbility,preDamageAbility} from "../../engine-kernel/src/stats";
export const corpsBehaviors:Record<string,string>={"owner:94":"enhancement.assassination-device","owner:736":"enhancement.join-the-corps","owner:926":"character.miss-constance","owner:1459":"character.telepath-hunter","owner:1483":"enhancement.the-eye"};
export const corpsIds=Object.keys(corpsBehaviors);
export function corpsSetup(id="owner:736"){
 const s=factionStatSetup(id);s.seat.race=id==="owner:1459"?"Narn":"Human";
 s.definition={...s.definition,behaviorRefsByRuleset:{"published-original-v1":corpsBehaviors[id]},coverageByRuleset:{"published-original-v1":"enabled"}};s.engine["deps"].catalog.set(id,s.definition);
 const host=statPeer(s,id==="owner:1483"?"Centauri":"Neutral","character",7,HUMAN),enemy=statPeer(s,"Human","character",10,NARN);
 if(id==="owner:1483"){s.sponsor=statPeer(s,"Centauri","character",5,HUMAN);s.sponsor.zone="innerCircle";}
 for(const card of [host,enemy]){const def=s.engine["def"](card);s.engine["deps"].catalog.set(def.id,{...def,printedAbilities:{...def.printedAbilities,leadership:30}});}
 if(s.definition.primaryType==="enhancement"){
  must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));
  for(let n=0;n<5;n++){const p=s.engine.state.pending;if(p?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));else if(p?.resume.flow==="attach-enhancement" || p?.resume.flow==="sponsor-enhancement-host")must(play(s.engine,HUMAN,host.id));else break;}
  expect(s.subject.attachedTo).toBe(host.id);
 }else enterFactionStat(s);
 return {...s,host,enemy,catalog:s.engine["deps"].catalog,other:factionOf(s.engine,NARN)};
}
export type CorpsSetup=ReturnType<typeof corpsSetup>;
export function attackConflict(s:CorpsSetup,target=s.enemy,ability:"psi"|"intrigue"="psi"){
 const conflict=conflictFor(s.engine,target.id,ability);conflict.commitments=[{instanceId:target.id,entryGeneration:target.entryGeneration,seatId:target.controllerSeat,sideSeat:target.controllerSeat,role:"oppose",sourceAbility:ability,asAbility:ability}];target.rotated=true;return conflict;
}
export const corpsRating=(s:CorpsSetup)=>{s.engine["reconcileDirectRating"]();return effectiveInfluenceRating(s.engine.state,s.seat,s.catalog);};
export const corpsMarks=(s:CorpsSetup)=>characterMarkCount(s.engine.state,s.host,"destiny",s.catalog);
export function probeCorpsCombat(id:string,counterpart?:CardDefinition){
 const s=corpsSetup(id);
 if(id==="owner:736"){expect(s.engine["race"](s.host)).toBe("Human");expect(s.engine["instancePsiCorps"](s.host)).toBe(true);s.subject.suppressed=true;expect(s.engine["race"](s.host)).toBe("Neutral");expect(s.engine["instancePsiCorps"](s.host)).toBe(false);}
 if(id==="owner:1483"){expect(corpsRating(s)).toBe(51);expect(corpsMarks(s)).toBe(1);s.subject.suppressed=true;expect(corpsRating(s)).toBe(50);expect(corpsMarks(s)).toBe(0);}
 if(id==="owner:926"){const c=conflictFor(s.engine,s.host.id,"psi");s.other.psiCorps=true;c.initiatorSeat=NARN;expect(s.engine["canParticipate"](s.subject,c,"oppose")).toBe(false);s.other.psiCorps=false;must(chooseAction(s.engine,HUMAN,`oppose:${s.subject.id}:${c.id}`));expect(c.commitments.some(e=>e.instanceId===s.subject.id)).toBe(true);}
 if(id==="owner:1459"){const c=attackConflict(s);must(chooseAction(s.engine,HUMAN,`attack:${s.subject.id}:${s.enemy.id}:${c.id}`));expect(s.enemy.normalDamage).toBe(5);expect(c.commitments.find(e=>e.instanceId===s.subject.id)).toMatchObject({sourceAbility:"intrigue",asAbility:"psi"});}
 if(id==="owner:94"){const c=attackConflict(s,s.enemy,"intrigue");must(chooseAction(s.engine,HUMAN,`attack:${s.host.id}:${s.enemy.id}:${c.id}`));expect(s.enemy.normalDamage).toBe(9);expect(s.host.normalDamage).toBe(9);}
 if(counterpart){
  const peer=injectCard(s.engine,NARN,counterpart,"support");
  if(id==="owner:736" && counterpart.primaryType==="character"){const actual=s.engine["def"](peer),psi=currentAbility(s.engine.state,peer,actual,"psi",s.catalog),race=s.engine["race"](peer),prohibited=!s.engine["hostTextBlanked"](peer) && Boolean(getBehavior(actual.behaviorRefsByRuleset["published-original-v1"])?.character?.cannotBePsiCorps);expect(s.engine["enhancementAttachmentLegal"](s.subject,peer),JSON.stringify({id:counterpart.id,race,psi,inputPsi:counterpart.printedAbilities.psi,actualPsi:actual.printedAbilities.psi})).toBe(["Neutral","Human"].includes(race??"Neutral") && psi>0 && !prohibited);}
  if(id==="owner:926"){s.subject.rotated=false;const c=conflictFor(s.engine,peer.id,"psi");c.targetCardId=peer.id;c.targetCardGeneration=peer.entryGeneration;expect(s.engine["canParticipate"](s.subject,c,"support")).toBe(!s.engine["instancePsiCorps"](peer));}
  if(id==="owner:1459")expect(Boolean(s.engine["combatConversion"](s.subject,peer))).toBe(counterpart.primaryType==="character" && preDamageAbility(s.engine.state,peer,counterpart,"psi",s.catalog)>0);
  if(id==="owner:1483")expect(s.engine["enhancementAttachmentLegal"](s.subject,peer)).toBe(counterpart.primaryType==="character" && s.engine["race"](peer)==="Centauri");
  if(id==="owner:94")expect(s.engine["fleetPreludeDamage"](s.host,peer)).toBe(counterpart.primaryType==="character"?1:0);
  if(id==="owner:1483"){s.subject.suppressed=false;const before=corpsRating(s);s.host.controllerSeat=NARN;expect(corpsRating(s)).toBe(before-1);expect(effectiveInfluenceRating(s.engine.state,s.other,s.catalog)).toBe(s.other.influenceRating);}
 }
 return s;
}
export {HUMAN,NARN,must,play,chooseAction,statPeer,conflictFor,injectCard};
