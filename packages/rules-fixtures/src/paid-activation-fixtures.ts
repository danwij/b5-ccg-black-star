import {effectiveInfluenceRating} from "../../engine-kernel/src/stats";
import {expect} from "vitest";
import {catalogMap,OWNER_POOL} from "@b5/card-catalog";
import type {CardDefinition} from "@b5/rules-api";
import {factionStatSetup,enterFactionStat,statPeer} from "./faction-stat-fixtures";
import {HUMAN,NARN,must,play,factionOf} from "./helpers";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
import {setSearchDeck} from "./filtered-search-fixtures";
export const paidBehaviors:Record<string,string>={"owner:298":"enhancement.crystal-cities","owner:332":"character.deeron","owner:545":"character.forell","owner:765":"character.kullenbrak","owner:981":"character.nejokk"};
export const paidIds=Object.keys(paidBehaviors);
export function paidSetup(id="owner:298"){
 const s=factionStatSetup(id);s.definition={...s.definition,behaviorRefsByRuleset:{"published-original-v1":paidBehaviors[id]},coverageByRuleset:{"published-original-v1":"enabled"}};s.engine["deps"].catalog.set(id,s.definition);
 const host=injectCard(s.engine,HUMAN,{...[...catalogMap().values()].find(def=>def.primaryType==="location")!,id:"fixture.paid-location",identityKey:"fixture.paid-location",printedRace:"Minbari",printedAbilities:{military:10}},"support");s.engine["deps"].catalog.set(host.definitionId,{...[...catalogMap().values()].find(def=>def.primaryType==="location")!,id:host.definitionId,identityKey:host.definitionId,printedRace:"Minbari",printedAbilities:{military:10}});
 if(id==="owner:298"){const sponsorDef=s.engine["def"](s.sponsor);s.engine["deps"].catalog.set(sponsorDef.id,{...sponsorDef,printedRace:"Minbari"});must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));for(let n=0;n<5;n++){const p=s.engine.state.pending;if(p?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));else if(p?.resume.flow==="attach-enhancement" || p?.resume.flow==="sponsor-enhancement-host")must(play(s.engine,HUMAN,host.id));else break;}expect(s.subject.attachedTo).toBe(host.id);}else enterFactionStat(s);
 s.seat.appliedInfluence=0;
 const enemy=statPeer(s,"Narn","character",8,NARN),conflict=conflictFor(s.engine,enemy.id,"diplomacy"),other=factionOf(s.engine,NARN);other.influenceRating=20;
 return {...s,host,enemy,conflict,other,catalog:s.engine["deps"].catalog};
}
export type PaidSetup=ReturnType<typeof paidSetup>;
export function eventGain(s:PaidSetup,seat=NARN){const event=injectCard(s.engine,seat,catalogMap().get("fixture.event.gain-one")!,"hand");must(chooseAction(s.engine,seat,`play:${event.id}`));return event;}
export function paidActivate(s:PaidSetup,target=s.conflict.id){let result=chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`);if(result.ok && s.engine.state.pending?.resume.flow==="activate-target")result=play(s.engine,HUMAN,target);return result;}
export const strength=(s:PaidSetup,role:"support"|"oppose")=>s.engine["activeStrengthAdjustments"](s.conflict).filter(e=>e.role===role).reduce((sum,e)=>sum+e.amount,0);
export function probePaidActivation(id:string,counterpart?:CardDefinition){
 const s=paidSetup(id);
 if(id==="owner:298"){must(paidActivate(s));expect(s.subject.rotated).toBe(false);expect(s.seat.appliedInfluence).toBe(0);must(play(s.engine,HUMAN,"oppose:7"));expect(strength(s,"oppose")).toBe(2);expect(s.seat.appliedInfluence).toBe(7);}
 if(id==="owner:332"){const match=OWNER_POOL.find(def=>def.id==="owner:94")!,deck=setSearchDeck(s.engine,[catalogMap().get("fixture.event.gain-one")!,...(counterpart?[counterpart]:[]),match]);const first=deck.find(card=>s.engine["matchesDeckSearch"](card,"character-enhancement"))!;must(paidActivate(s));expect(first.zone).toBe("hand");expect(s.engine.state.deckOrder[HUMAN]).not.toContain(first.id);expect(s.seat.appliedInfluence).toBe(5);}
 if(id==="owner:545"){s.seat.race="Minbari";s.seat.influenceRating=13;s.other.race="Minbari";s.other.influenceRating=23;must(paidActivate(s));expect(s.subject.chaos).toBe(3);}
 if(id==="owner:981"){s.sponsor.marks.conspiracy=4;must(paidActivate(s));expect(strength(s,"oppose")).toBe(4);expect(s.seat.appliedInfluence).toBe(3);expect(s.conflict.commitments.some(e=>e.instanceId===s.subject.id)).toBe(false);}
 if(id==="owner:765"){eventGain(s);const before=s.seat.influenceRating,other=s.other.influenceRating;must(paidActivate(s,s.other.ambassadorInstanceId!));expect(s.seat.influenceRating).toBe(before+1);expect(s.other.influenceRating).toBe(other-1);expect(s.seat.appliedInfluence).toBe(5);expect(paidActivate(s,s.other.ambassadorInstanceId!).ok).toBe(false);}
 if(counterpart && id!=="owner:332"){
  const peer=injectCard(s.engine,HUMAN,counterpart,"support");
  if(id==="owner:298")expect(s.engine["enhancementAttachmentLegal"](s.subject,peer)).toBe(counterpart.primaryType==="location" && s.engine["race"](peer)==="Minbari");
  if(id==="owner:981"){s.sponsor.marks.conspiracy=0;expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,s.engine["behavior"](s.subject)!.character!.activated!,undefined,s.conflict.id)).toBe(s.engine["factionMarkTotal"](s.seat,"conspiracy")>=3);}
  if(id==="owner:765")expect(s.engine["gainedInfluenceFromEvent"](HUMAN)).toBe(false);
  if(id==="owner:545"){const before=s.subject.chaos;s.subject.rotated=false;must(paidActivate(s));expect(s.subject.chaos).toBe(before+Math.floor((effectiveInfluenceRating(s.engine.state,s.seat,s.catalog)+effectiveInfluenceRating(s.engine.state,s.other,s.catalog))/12));}
 }
 return s;
}
export {HUMAN,NARN,must,play,chooseAction,statPeer,conflictFor,injectCard,setSearchDeck};
