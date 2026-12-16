import {expect} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import {injectCard} from "./card-matrix/inject";
import {OWNER_POOL} from "@b5/card-catalog";
import {currentAbility} from "@b5/engine-kernel";
import {factionStatSetup,statPeer} from "./faction-stat-fixtures";
import {HUMAN,NARN,must,play} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
export const wire=(x:unknown)=>JSON.parse(JSON.stringify(x));
export const flagshipBehaviors:Record<string,string>={"owner:43":"enhancement.agamemnon","owner:53":"enhancement.alexander","owner:129":"enhancement.besters-black-omega","owner:444":"enhancement.emfeeli","owner:1132":"enhancement.pride-of-the-khari"};
export const flagshipIds=Object.keys(flagshipBehaviors);
export function setup(id="owner:43",behavior?:string){
 const s=factionStatSetup(id);
 behavior??=s.definition.behaviorRefsByRuleset["published-original-v1"]??flagshipBehaviors[id];
 if(behavior)s.definition={...s.definition,behaviorRefsByRuleset:{...s.definition.behaviorRefsByRuleset,"published-original-v1":behavior},coverageByRuleset:{...s.definition.coverageByRuleset,"published-original-v1":"enabled"}};
 s.engine["deps"].catalog.set(s.definition.id,s.definition);
 const fleet=statPeer(s,s.definition.raceRestricted?s.definition.printedRace!:"Human","fleet",10,HUMAN),first=statPeer(s,"Human","character",3,HUMAN),second=statPeer(s,"Human","character",4,HUMAN),third=statPeer(s,"Human","character",2,HUMAN);
 if(id==="owner:129"){const def=s.engine["deps"].catalog.get(fleet.definitionId)!;s.engine["deps"].catalog.set(def.id,{...def,boldTraits:["Psi Corps."]});s.seat.psiCorps=true;}
 must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));
 for(let n=0;n<4;n++){const p=s.engine.state.pending;if(p?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));else if(p?.resume.flow==="attach-enhancement")must(play(s.engine,HUMAN,fleet.id));else break;}
 expect(s.subject.attachedTo).toBe(fleet.id);return {...s,fleet,first,second,third};
}
export function lead(s:ReturnType<typeof setup>,card=s.first){return chooseAction(s.engine,HUMAN,`lead:${card.id}:${s.fleet.id}`);}
export function military(s:ReturnType<typeof setup>){const fleet=s.engine.state.instances[s.fleet.id];return currentAbility(s.engine.state,fleet,s.engine["deps"].catalog.get(fleet.definitionId)!,"military",s.engine["deps"].catalog);}


export function probeFlagship(id:string,counterpart?:import("@b5/rules-api").CardDefinition){
 const s=setup(id),catalog=s.engine["deps"].catalog;
 expect(s.engine["enhancementAttachmentLegal"](s.subject,s.first)).toBe(false);
 if(id==="owner:43"){must(lead(s));must(lead(s,s.second));expect(military(s)).toBe(17);expect(lead(s,s.third).ok).toBe(false);}
 if(id==="owner:53"){const enemy=statPeer(s,"Narn","fleet",10,NARN),opponent=statPeer(s,"Narn","character",2,NARN);must(lead(s));opponent.leaderOf=enemy.id;expect(s.engine["appliesFirstStrike"](s.fleet,enemy,true)).toBe(true);expect(s.engine["appliesFirstStrike"](s.fleet,enemy,false)).toBe(false);}
 if(id==="owner:129"){const def=catalog.get(s.first.definitionId)!;catalog.set(def.id,{...def,printedAbilities:{leadership:0,psi:5}});must(lead(s));expect(currentAbility(s.engine.state,s.first,catalog.get(s.first.definitionId)!,"leadership",catalog)).toBe(3);expect(military(s)).toBe(13);}
 if(id==="owner:444"){s.fleet.normalDamage=3;s.seat.influenceRating=0;s.seat.appliedInfluence=0;must(chooseAction(s.engine,HUMAN,`repair:${s.fleet.id}`));must(play(s.engine,HUMAN,"2"));expect(s.fleet.normalDamage).toBe(1);expect(s.fleet.rotated).toBe(true);expect(s.seat.appliedInfluence).toBe(0);}
 if(id==="owner:1132"){expect(military(s)).toBe(12);s.subject.suppressed=true;expect(military(s)).toBe(10);s.subject.suppressed=false;}
 if(counterpart){
  const peer=injectCard(s.engine,HUMAN,counterpart,"support");
  const legal=s.engine["enhancementAttachmentLegal"](s.subject,peer);
  if(counterpart.primaryType!=="fleet")expect(legal).toBe(false);
  if(counterpart.primaryType==="enhancement" && counterpart.boldTraits.some(t=>/flagship/i.test(t)))expect(s.engine["flagshipControlAllowed"](peer,HUMAN)).toBe(false);
  if(counterpart.primaryType==="fleet"){
   s.engine.state.phase="ready";for(const seat of s.engine.state.factions)seat.conflictDeclared=false;
   s.engine["promptFlagshipTransfers"]("endReady",[HUMAN]);
   const pending=s.engine.state.pending,moves=pending?.resume.flow==="flagship-transfer"?pending.resume.moves as Array<{hostId:string}>:[];
   const index=moves.findIndex(move=>move.hostId===peer.id);
   expect(index>=0).toBe(legal);
   if(legal){must(play(s.engine,HUMAN,`move:${index}`));expect(s.engine.state.instances[s.subject.id].attachedTo).toBe(peer.id);}
  }
 }
 if(!counterpart){
  expect(s.seat.influenceRating).toBeGreaterThanOrEqual(0);expect(s.seat.appliedInfluence).toBeGreaterThanOrEqual(0);
  for(const card of Object.values(s.engine.state.instances)){expect(card.normalDamage).toBeGreaterThanOrEqual(0);expect(card.severeDamage).toBeGreaterThanOrEqual(0);}
  const flagships=Object.values(s.engine.state.instances).filter(card=>card.controllerSeat===HUMAN && ["support","innerCircle"].includes(card.zone) && s.engine["def"](card).boldTraits.some(t=>/flagship/i.test(t)));
  expect(flagships.map(card=>card.id)).toEqual([s.subject.id]);
 }
 return s;
}
