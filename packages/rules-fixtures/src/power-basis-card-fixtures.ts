import {getBehavior} from "@b5/card-behaviors";
import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {startAction,HUMAN,NARN,factionOf,must,play,command} from "./helpers";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {injectCard as baseInject} from "./card-matrix/inject";
export const injectCard:typeof baseInject=(engine,seat,definition,zone)=>{const card=baseInject(engine,seat,definition,zone);if(zone==="deck")(engine.state.deckOrder[seat]??=[]).push(card.id);return card;};
import {powerOf,effectiveInfluenceRating} from "../../engine-kernel/src/stats";
export const powerBehaviors:Record<string,string>={"owner:508":"event.find-focus","owner:529":"aftermath.foiled-scheme","owner:1543":"enhancement.to-stand-alone","owner:1643":"agenda.vorlon-universe","owner:1669":"enhancement.we-are-not-impressed"};
export const powerIds=Object.keys(powerBehaviors);
export function powerSetup(id="owner:1543",zone?:"hand"|"support"|"agenda"){
 const engine=startAction(),catalog=engine["deps"].catalog;
 for(const [key,behavior]of Object.entries(powerBehaviors))catalog.set(key,{...catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":behavior}});
 const seat=factionOf(engine,HUMAN),other=factionOf(engine,NARN);seat.influenceRating=30;seat.appliedInfluence=0;other.influenceRating=10;other.appliedInfluence=0;
 for(const card of Object.values(engine.state.instances))if(card.zone==="agenda")engine["removeInstance"](card,"removed");
 const host=engine.state.instances[seat.ambassadorInstanceId!];host.rotated=false;
 const definition=catalog.get(id)!,subject=injectCard(engine,HUMAN,definition,zone??(id==="owner:1643"?"agenda":id==="owner:508"||id==="owner:529"?"hand":"support"));
 if(id==="owner:1543")subject.enhancedFactionSeat=HUMAN;
 if(id==="owner:1669")subject.uncontrolledGlobal=true;
 return {engine,catalog,seat,other,host,definition,subject};
}
export function probePower(id:string,peer?:CardDefinition){
 const s=powerSetup(id);s.seat.powerBonus=9;
 const ignoresInfluenceOnly=peer?.primaryType==="agenda" && getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.agenda?.ignoreInfluenceOnlyPower;

 if(id==="owner:1543"||id==="owner:1669"){
  if(peer){const target=injectCard(s.engine,HUMAN,peer,peer.primaryType==="agenda"?"agenda":"support");if(peer.primaryType==="character")target.marks.destiny=1;if(id==="owner:1669" && peer.primaryType==="event")expect(s.engine["eventHostProtected"](NARN,s.subject.id,"enhancement")).toBe(true);}
  s.subject.suppressed=true;const unrestricted=powerOf(s.seat,s.engine.state,s.catalog);s.subject.suppressed=false;
  expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(ignoresInfluenceOnly?unrestricted:effectiveInfluenceRating(s.engine.state,s.seat,s.catalog));s.engine["removeInstance"](s.subject,"discard");expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(unrestricted);
 }else if(id==="owner:508"){
  const candidate=peer?.primaryType==="agenda"?injectCard(s.engine,HUMAN,peer,"deck"):undefined;
  const legal=candidate && s.engine["canSponsor"](s.seat,candidate,true);
  const agenda=legal?candidate:injectCard(s.engine,HUMAN,s.catalog.get("owner:1643")!,"deck");injectCard(s.engine,HUMAN,s.catalog.get("owner:91")!,"deck");must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));expect(s.engine.state.pending?.resume.flow).toBe("find-focus-agenda");must(play(s.engine,HUMAN,agenda.id));expect(agenda.zone).toBe("agenda");expect(s.seat.appliedInfluence).toBe(8);expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(ignoresInfluenceOnly?39:30);
 }else if(id==="owner:529"){
  s.other.influenceRating=39;
  const agenda=injectCard(s.engine,HUMAN,peer?.primaryType==="agenda"?peer:s.catalog.get("owner:91")!,"agenda");s.host.marks.destiny=1;
  const conflict=conflictFor(s.engine,s.host.id);conflict.status="resolved";conflict.won=false;conflict.support=0;conflict.opposition=25;s.engine.state.resolvingConflictId=conflict.id;s.engine.state.phase="resolution";
  s.engine.state.pending={decisionId:"foiled",chooserSeat:HUMAN,kind:"aftermath",optional:false,visibility:"public",prompt:"Aftermath",publicPrompt:"Aftermath",options:[{id:`aftermath:${s.subject.id}`,label:"Play Foiled Scheme"}],min:1,max:1,resume:{flow:"aftermath"}};
  must(play(s.engine,HUMAN,`aftermath:${s.subject.id}`));if(s.engine.state.pending?.options.some(option=>option.id===agenda.id))must(play(s.engine,HUMAN,agenda.id));expect(s.subject.attachedTo).toBe(agenda.id);expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(39);
 }else{
  if(peer?.primaryType==="character")injectCard(s.engine,NARN,peer,"support").marks.vorlon=1;
  s.host.marks.vorlon=1;s.engine.state.instances[s.other.ambassadorInstanceId!].marks.vorlon=1;s.engine["checkVictory"]();expect(s.engine.state.winners).toContainEqual({seatId:HUMAN,method:"agenda"});
 }
 return s;
}
export {HUMAN,NARN,factionOf,must,play,command,chooseAction,conflictFor,powerOf};
