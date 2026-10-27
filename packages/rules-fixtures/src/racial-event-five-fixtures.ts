import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import type {CardDefinition,CardType,AbilityName} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor,command} from "./power-basis-card-fixtures";
export const racialRefs:Record<string,string>={"owner:171":"event.brevari","owner:522":"event.flarn","owner:1117":"event.power-play","owner:1696":"event.wisdom-of-gquan","owner:1718":"event.you-know-my-reputation"};
export const racialIds=Object.keys(racialRefs);
export function racialSetup(id:string,race=id==="owner:171"?"Centauri":id==="owner:522"?"Minbari":"Narn"){const s=powerSetup(id,"hand");for(const[key,ref]of Object.entries(racialRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});s.seat.influenceRating=30;s.other.influenceRating=20;s.seat.unrest=1;const targetDef:CardDefinition={...s.catalog.get("fixture.human.diplomat")!,id:`racial-target-${s.engine.state.nextSerial++}`,identityKey:`racial-target-${s.engine.state.nextSerial++}`,printedRace:race,boldTraits:[],printedMarks:{},printedAbilities:{diplomacy:8,intrigue:0,leadership:3,psi:0},behaviorRefsByRuleset:{}};s.catalog.set(targetDef.id,targetDef);const target=injectCard(s.engine,["owner:1117","owner:1696"].includes(id)?HUMAN:NARN,targetDef,"support"),fleet=injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.cruiser")!,"support");if(id==="owner:1696")s.host.marks.destiny=5;if(id==="owner:1718")s.host.marks={destiny:2,shadow:1,vorlon:1};return {...s,definition:s.catalog.get(id)!,target,targetDef,fleet};}
export type RacialSetup=ReturnType<typeof racialSetup>;
export function racialRating(s:RacialSetup,card=s.target,ability:AbilityName="diplomacy"){return currentAbility(s.engine.state,card,s.catalog.get(card.definitionId)!,ability,s.catalog);}
export function racialPlay(s:RacialSetup,unrest=2,fleets=[s.fleet.id],targetId=s.target.id){must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));for(let i=0;i<8;i++){const p=s.engine.state.pending;if(!p || p.resume.flow==="action")break;if(p.resume.flow==="target")must(play(s.engine,HUMAN,targetId));else if(p.resume.flow==="racial-event-options"){if(s.definition.id==="owner:1117")must(play(s.engine,HUMAN,String(unrest)));else must(command(s.engine,HUMAN,"submitChoice",{decisionId:p.decisionId,optionIds:fleets}));}else break;}}
export function racialSnapshot(s:RacialSetup){const engine=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of[HUMAN,NARN,"spectator"])expect(engine.project(seat)).toEqual(s.engine.project(seat));return engine;}
export function racialReverse(s:RacialSetup){const record=s.engine.state.eventPlays.find(e=>e.sourceInstanceId===s.subject.id)!,counter=injectCard(s.engine,NARN,[...s.catalog.values()].find(c=>c.behaviorRefsByRuleset["published-original-v1"]==="event.not-meant-to-be")!,"hand");s.other.influenceRating=40;must(chooseAction(s.engine,NARN,`play:${counter.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,NARN,record.id));expect(record.reversed).toBe(true);}
export function racialEnd(s:RacialSetup){s.seat.influenceRating=10;s.other.influenceRating=10;s.engine.state.pending=null;s.engine["checkVictory"]();}
export function probeRacial(definition:CardDefinition,peer?:CardDefinition){const s=racialSetup(definition.id);const before=racialRating(s),ambassador=rar(s);racialPlay(s);
 if(definition.id==="owner:171"||definition.id==="owner:522"){expect(racialRating(s)).toBe(before+1);expect(racialRating(s,s.target,"intrigue")).toBe(definition.id==="owner:171"?0:1);expect(racialRating(s,s.target,"psi")).toBe(0);}
 if(definition.id==="owner:1117"){expect(s.seat.unrest).toBe(3);expect(s.engine["markTotal"](s.target,"shadow")).toBe(2);}
 if(definition.id==="owner:1696"){expect(s.target.attackDamageResistUntilEot).toBe(3);expect(s.engine.state.endTurnEventReturns).toHaveLength(1);}
 if(definition.id==="owner:1718"){expect(rar(s)).toBe(ambassador+5);expect(s.fleet.rotated).toBe(true);}
 if(peer?.primaryType==="character"){
  const target=injectCard(s.engine,["owner:1117","owner:1696","owner:1718"].includes(definition.id)?HUMAN:NARN,peer,"support");
  if(definition.id==="owner:171"||definition.id==="owner:522"){
   s.subject=injectCard(s.engine,HUMAN,s.definition,"hand");const race=s.engine["race"](target),resistance=target.attackDamageResistUntilEot??0,damage=target.normalDamage,paid=s.other.appliedInfluence;racialPlay(s,2,[],target.id);
   if(race==="Human"){if(definition.id==="owner:522")expect(target.rotated).toBe(true);else expect(target.attackDamageResistUntilEot).toBe(resistance+1);}
   if(race==="Narn"||definition.id==="owner:522"&&race==="Centauri")expect(target.normalDamage>damage || target.neutralized).toBe(true);
   if(race==="Non-Aligned"&&!s.engine["isSpeciesMember"](target,"Pak'ma'ra"))expect(s.other.appliedInfluence).toBe(paid+1);
  }else if(definition.id==="owner:1117"){
   s.subject=injectCard(s.engine,HUMAN,s.definition,"hand");const legal=s.engine["markGainAllowed"](target,"shadow")&&s.engine["markCompatible"](s.seat,"shadow");if(legal){const before=s.engine["markTotal"](target,"shadow");racialPlay(s,1,[],target.id);expect(s.engine["markTotal"](target,"shadow")).toBe(before+1);}else{const before=s.engine["markTotal"](target,"shadow");racialPlay(s,0,[],target.id);expect(s.engine["markTotal"](target,"shadow")).toBe(before);}
  }else if(definition.id==="owner:1718"){
   if(!s.engine["promotionRestriction"](target)){target.zone="innerCircle";s.seat.ambassadorInstanceId=target.id;s.subject=injectCard(s.engine,HUMAN,s.definition,"hand");const before=racialRating(s,target),marks=(["destiny","shadow","vorlon"] as const).reduce((n,m)=>n+s.engine["markTotal"](target,m),0);racialPlay(s,2,[]);expect(racialRating(s,target)).toBe(before+marks);}else expect(s.engine["canPromote"](s.seat,target)).toBe(false);
  }else if(definition.id==="owner:1696"){
   s.subject=injectCard(s.engine,HUMAN,s.definition,"hand");const before=target.attackDamageResistUntilEot??0;racialPlay(s);expect(target.attackDamageResistUntilEot??0).toBe(before+(s.engine["race"](target)==="Narn"?3:0));
  }
 }
 if(peer?.primaryType==="fleet"&&definition.id==="owner:1718"){
  const fleet=injectCard(s.engine,HUMAN,peer,"support");s.subject=injectCard(s.engine,HUMAN,s.definition,"hand");const before=rar(s),legal=s.engine["reputationFleets"](HUMAN).some(c=>c.id===fleet.id);racialPlay(s,2,legal?[fleet.id]:[]);expect(rar(s)).toBe(before+4+(legal?1:0));expect(fleet.rotated).toBe(legal);
 }
 return s;}
function rar(s:RacialSetup){return racialRating(s,s.host);}
export {HUMAN,NARN,must,play,command,chooseAction,injectCard,conflictFor};
