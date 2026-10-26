import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor} from "./power-basis-card-fixtures";
export const searchServiceRefs:Record<string,string>={"owner:793":"character.leonard-anderson","owner:824":"character.lord-kiro","owner:842":"character.luis-santiago","owner:919":"character.minister-chorlini","owner:920":"character.minister-durano"};
export const searchServiceIds=Object.keys(searchServiceRefs);
export function searchServicesSetup(id="owner:793",zone:"hand"|"support"="support"){
 const s=powerSetup(id,zone);for(const[key,ref]of Object.entries(searchServiceRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.seat.race=["owner:824","owner:919","owner:920"].includes(id)?"Centauri":"Human";s.host.loyaltyRace=s.seat.race;s.seat.influenceRating=50;s.other.influenceRating=50;s.subject.marks={};for(const seat of s.engine.state.factions)s.engine.state.preferences[seat.seatId]={autoDeclineOptional:false};
 return {...s,get definition(){return s.catalog.get(s.subject.definitionId)!},get subject(){return s.engine.state.instances[s.subject.id]},get host(){return s.engine.state.instances[s.host.id]},get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!}};
}
export type SearchServicesSetup=ReturnType<typeof searchServicesSetup>;
export function serviceCard(s:SearchServicesSetup,type:"fleet"|"contingency"|"location",zone:"deck"|"hand"|"support"|"discard"="deck",race=s.seat.race,babylon=false){
 const base=[...s.catalog.values()].find(c=>c.primaryType===type)!,definition={...base,id:`fixture.search-service-${s.engine.state.nextSerial++}`,name:`Search ${type} ${s.engine.state.nextSerial++}`,identityKey:`search-service-${s.engine.state.nextSerial++}`,primaryType:type,printedRace:race,printedCost:6,printedAbilities:type==="fleet"?{military:6}:type==="location"?{military:4}:{},printedMarks:{},boldTraits:[],subtypes:babylon?["Babylon 5"]:[],behaviorRefsByRuleset:{}};s.catalog.set(definition.id,definition);return injectCard(s.engine,HUMAN,definition,zone);
}
export function searchAction(s:SearchServicesSetup){return `retrieve-card:${s.subject.id}:${s.subject.entryGeneration}`;}
export function useSearch(s:SearchServicesSetup,handId?:string){must(chooseAction(s.engine,HUMAN,searchAction(s)));if(s.engine.state.pending?.resume.flow==="character-retrieval-cost")must(play(s.engine,HUMAN,handId!));}
export function settleSearch(s:SearchServicesSetup,id?:string){if(s.engine.state.pending?.resume.flow==="character-retrieval-search")must(play(s.engine,HUMAN,id??s.engine.state.pending.options[0].id));for(let i=0;i<20 && s.engine.state.pending?.kind==="response";i++)must(play(s.engine,s.engine.state.pending.chooserSeat,"decline"));}
export function snapshotSearch(s:SearchServicesSetup){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of[HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function changeHumanUnrest(s:SearchServicesSetup,amount=2){s.other.race="Human";s.engine["applyOps"](HUMAN,s.subject,[{op:"adjustUnrest",who:"target",amount}],[`seat:${NARN}`]);}
export function changeHumanTension(s:SearchServicesSetup,amount=2,key="Human->Narn"){const before=s.engine.state.tensions[key]??2,after=s.engine["setTension"](key,before+amount);s.engine["recordTensionChange"](key,after-before);return key;}
export function sourceValue(s:SearchServicesSetup,ability:"leadership"|"diplomacy"="leadership"){return currentAbility(s.engine.state,s.subject,s.definition,ability,s.catalog);}
export function sourceSponsor(s:SearchServicesSetup){must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));}
export function probeSearchServices(definition:CardDefinition,peer?:CardDefinition){
 const s=searchServicesSetup(definition.id);
 if(definition.id==="owner:842"){
  s.seat.race="Centauri";changeHumanUnrest(s);const before=s.engine.state.changeLog.find(c=>c.kind==="unrest" && c.unrestSeatId===NARN)!.before!;
  const plans=s.engine["restoreRaceStatPlans"](HUMAN);expect(plans).toHaveLength(1);must(chooseAction(s.engine,HUMAN,plans[0].id));expect(s.other.unrest).toBe(before);expect(s.subject.rotated).toBe(true);expect(s.engine["canPromote"](s.seat,s.subject)).toBe(false);
 }else{
  const hand=definition.id==="owner:793"?serviceCard(s,"fleet","hand"):undefined;
  let wanted=definition.id==="owner:824"?injectCard(s.engine,HUMAN,s.catalog.get("owner:1483")!,"deck"):serviceCard(s,definition.id==="owner:920"?"contingency":"fleet",definition.id==="owner:920"?"discard":"deck",s.seat.race,definition.id==="owner:793");
  if(definition.id==="owner:919"){const def=s.catalog.get(wanted.definitionId)!;s.catalog.set(def.id,{...def,behaviorRefsByRuleset:{"published-original-v1":"fleet.home-defense"}});}
  if(peer){const candidate=injectCard(s.engine,HUMAN,peer,definition.id==="owner:920"?"discard":"deck"),spec=s.engine["behavior"](s.subject)!.character!.retrievalAction!,matches=s.engine["characterRetrievalMatches"](HUMAN,spec).some(card=>card.id===candidate.id);if(definition.id==="owner:793")expect(matches).toBe(peer.primaryType==="fleet" && (peer.printedRace==="Babylon 5" || peer.subtypes.includes("Babylon 5")));if(definition.id==="owner:920")expect(matches).toBe(peer.primaryType==="contingency");if(definition.id==="owner:919")expect(matches).toBe(peer.primaryType==="fleet" && Boolean(s.engine["behavior"](candidate)?.fleet?.homeDefenseOnly));if(definition.id==="owner:824"){expect(matches).toBe(peer.name==="The Eye" && s.engine["identityAllows"](peer) && s.engine["enhancementAttachmentLegal"](candidate,s.host));if(peer.primaryType==="character"){const host=s.host.id;s.seat.ambassadorInstanceId=candidate.id;const legal=s.engine["characterRetrievalMatches"](HUMAN,spec).some(c=>c.id===wanted.id);expect(legal).toBe(false);s.seat.ambassadorInstanceId=host;}}if(definition.id==="owner:919" && peer.primaryType==="location"){const base=s.engine["promotionCost"](s.seat,s.subject);s.engine["moveZone"](candidate,"support");const eligible=peer.printedRace==="Centauri" && !s.engine["behavior"](candidate)?.location?.racialHomeworld && !peer.boldTraits.some(t=>/homeworld/i.test(t));expect(s.engine["promotionCost"](s.seat,s.subject)).toBe(base-(eligible?3:0));}}
  const rating=s.seat.influenceRating;useSearch(s,hand?.id);settleSearch(s,wanted.id);
  expect(s.subject.zone).toBe(definition.id==="owner:824"?"discard":"support");
  expect(s.engine.state.instances[wanted.id].zone).toBe(definition.id==="owner:824"?"support":"hand");
  if(definition.id==="owner:824"){expect(s.engine.state.instances[wanted.id].attachedTo).toBe(s.host.id);expect(s.host.rotated).toBe(false);expect(s.engine.state.instances[wanted.id].lastEntryMethod).toBe("putIntoPlay");}
  else expect(s.subject.rotated).toBe(true);
  if(hand)expect(s.engine.state.instances[hand.id].zone).toBe("discard");
  expect(s.seat.appliedInfluence).toBe(definition.id==="owner:919"?2:0);expect(s.seat.influenceRating).toBe(rating+(definition.id==="owner:824"?1:definition.id==="owner:920"?-1:0));
 }
 snapshotSearch(s);return s;
}
export{HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor};
