import {expect} from "vitest";
import type {CardDefinition,CardType,AbilityName} from "@b5/rules-api";
import {currentAbility,greatestPreDamage,cardTextBlanked} from "../../engine-kernel/src/stats";
import {powerSetup,HUMAN,NARN,must,injectCard,conflictFor} from "./power-basis-card-fixtures";
import {resolutionDeclare,resolutionJoin,resolutionResolve} from "./conflict-resolution-five-fixtures";
export {HUMAN,NARN,must,injectCard,currentAbility,cardTextBlanked,conflictFor};
export const specialistRefs:Record<string,string>={"owner:66":"alwyn","owner:744":"justin","owner:880":"master-darkness","owner:1026":"nug-ulg","owner:1416":"suarez"};
export const specialistIds=Object.keys(specialistRefs);
export function specialistSetup(id:string,peer?:CardDefinition){
 const s=powerSetup(id,id==="owner:744"?"hand":"support");for(const [id,ref]of Object.entries(specialistRefs))s.catalog.set(id,{...s.catalog.get(id)!,behaviorRefsByRuleset:{"published-original-v1":`character.${ref}`}});s.definition=s.catalog.get(id)!;
 s.seat.influenceRating=100;s.other.influenceRating=100;s.seat.unrest=1;s.host.rotated=false;
 for(const f of s.engine.state.factions)s.engine.state.preferences[f.seatId].autoDeclineOptional=false;
 const create=(id:string,type:CardType="character")=>{const d:CardDefinition={...s.catalog.get("fixture.human.diplomat")!,id,name:id,primaryType:type,printedRace:"Neutral",printedCost:4,personalityKey:null,identityKey:id,identityClass:"multiple",printedAbilities:type==="character"?{diplomacy:8,intrigue:3,psi:2,leadership:2}:type==="fleet"?{military:8}:{},printedMarks:{},boldTraits:[],normalizedTraits:[],printedText:"Fixture card.",effectiveTextByRuleset:{"published-original-v1":"Fixture card."},behaviorRefsByRuleset:{}};s.catalog.set(id,d);return d;};
 const targetType=id==="owner:66"?"fleet":id==="owner:1416"?"group":"character",target=injectCard(s.engine,id==="owner:744"||id==="owner:1026"?HUMAN:NARN,peer?.primaryType===targetType?peer:create("specialist-target",targetType),id==="owner:1026"?"innerCircle":"support");
 target.marks={};if(["owner:744","owner:880"].includes(id))target.marks.shadow=2;
 if(id==="owner:744"){s.host.marks.shadow=8;s.subject.marks={};}
 if(id==="owner:1416")s.subject.zone="innerCircle";
 if(id==="owner:880"){s.subject.zone="innerCircle";s.seat.race="Drakh";s.seat.drakh=true;s.seat.ambassadorInstanceId=s.subject.id;}
 const fleet=injectCard(s.engine,HUMAN,create("specialist-fleet","fleet"),"support"),friend=injectCard(s.engine,HUMAN,create("specialist-friend"),"innerCircle");
 const fallbackDefinition=[...s.catalog.values()].find(d=>d.primaryType==="conflict" && d.id.startsWith("owner:") && d.coverageByRuleset["published-original-v1"]==="enabled" && /Babylon\s+4/i.test(d.effectiveTextByRuleset["published-original-v1"]??d.printedText))!;
 const fallback=id==="owner:1026"?injectCard(s.engine,HUMAN,fallbackDefinition,"deck"):undefined,peerCard=id==="owner:1026"&&peer?injectCard(s.engine,HUMAN,peer,"deck"):id==="owner:744"&&peer?.primaryType==="aftermath"?injectCard(s.engine,NARN,peer,"hand"):undefined;
 if(fallback){const front=[...(peerCard?[peerCard.id]:[]),fallback.id];s.engine.state.deckOrder[HUMAN]=[...front,...s.engine.state.deckOrder[HUMAN].filter(id=>!front.includes(id))];}
 return {...s,target,fleet,friend,fallback,peerCard,create,conflict:undefined as unknown as ReturnType<typeof conflictFor>};
}
export type SpecialistSetup=ReturnType<typeof specialistSetup>;
export function refreshSpecialist(s:SpecialistSetup){for(const key of ["subject","host","target","fleet","friend","fallback","peerCard"] as const){const c=s[key];if(c)(s as any)[key]=s.engine.state.instances[c.id];}s.seat=s.engine.state.factions.find(f=>f.seatId===HUMAN)!;s.other=s.engine.state.factions.find(f=>f.seatId===NARN)!;if(s.conflict)s.conflict=s.engine.state.conflicts.find(c=>c.id===s.conflict.id)!;}
export function specialSubmit(s:SpecialistSetup,ids:string|string[]){const p=s.engine.state.pending!;const r=s.engine.apply(p.chooserSeat,{matchId:s.engine.state.matchId,commandId:`specialist-${s.engine.state.nextSerial}-${p.decisionId}`,expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:typeof ids==="string"?[ids]:ids}});refreshSpecialist(s);return r;}
export function specialAction(s:SpecialistSetup,option:string,actor=HUMAN){s.engine.state.pending={decisionId:`specialist-action-${s.engine.state.nextSerial++}`,chooserSeat:actor,kind:"action",optional:false,visibility:"public",prompt:"Action",publicPrompt:"Action",options:[{id:option,label:option}],min:1,max:1,resume:{flow:"action"}};return specialSubmit(s,option);}
export function sponsorJustin(s:SpecialistSetup){must(specialAction(s,`sponsor:${s.subject.id}`));for(let i=0;i<5;i++){const p=s.engine.state.pending;if(p?.kind==="sponsor-pick")must(specialSubmit(s,s.host.id));else break;}expect(s.subject.zone).toBe("support");expect(s.subject.sponsoredBySeat).toBe(HUMAN);expect(s.subject.lastEntryMethod).toBe("sponsor");}
export function activateSpecialist(s:SpecialistSetup,target=s.target.id,ability:AbilityName="diplomacy"){
 must(specialAction(s,`activate:${s.subject.id}`));for(let i=0;i<8;i++){const p=s.engine.state.pending;if(p?.resume.flow==="alwyn-ability")must(specialSubmit(s,ability));else if(p?.kind==="activate-target"||p?.resume.flow==="activate-target")must(specialSubmit(s,target));else break;}expect(s.subject.rotated).toBe(true);
}
export function retrieveNug(s:SpecialistSetup){must(specialAction(s,`retrieve-card:${s.subject.id}:${s.subject.entryGeneration}`));for(let i=0;i<5;i++){const p=s.engine.state.pending;if(p?.resume.flow==="character-retrieval-search")must(specialSubmit(s,p.options[0].id));else break;}}
export function nugConflict(s:SpecialistSetup){
 const d:CardDefinition={...s.catalog.get("fixture.conflict.diplomacy")!,id:"specialist-babylon4",name:"Specialist Babylon 4 fixture",identityKey:"specialist-babylon4",boldTraits:["Babylon 4"],subtypes:["Diplomacy","Babylon 4"],printedText:"Babylon 4 Conflict.",effectiveTextByRuleset:{"published-original-v1":"Babylon 4 Conflict."}};s.catalog.set(d.id,d);const card=injectCard(s.engine,HUMAN,d,"hand"),r={...s,subject:card,definition:d,member:s.target,victim:s.friend,peerCard:undefined};
 resolutionDeclare(r as any);resolutionJoin(r as any,s.target.id);s.conflict=r.conflict;resolutionResolve(r as any);refreshSpecialist(s);return s.conflict;
}
export function probeSpecialist(definition:CardDefinition,peer?:CardDefinition){
 const s=specialistSetup(definition.id,peer),id=definition.id;
 if(id==="owner:66"){
  const threshold=Math.max(1,greatestPreDamage(s.engine.state,s.target,s.catalog.get(s.target.definitionId)!,s.catalog)),incoming=currentAbility(s.engine.state,s.target,s.catalog.get(s.target.definitionId)!,"military",s.catalog);activateSpecialist(s);
  expect(s.target.neutralized).toBe(3>=threshold);expect(s.target.severeDamage).toBe(Math.max(0,3-threshold));expect(s.target.normalDamage).toBe(3<threshold?3:0);expect(s.subject.neutralized).toBe(incoming>=3);expect(s.subject.severeDamage).toBe(Math.max(0,incoming-3));expect(s.seat.appliedInfluence).toBe(0);
 }else if(id==="owner:744"){
  sponsorJustin(s);const blocked=!!peer && peer.primaryType==="character" && ((peer.printedMarks.vorlon??0)>0 || peer.boldTraits.some(t=>/\bRanger\b/i.test(t)));if(blocked){const paid=s.seat.appliedInfluence,marks=s.target.marks.shadow;expect(specialAction(s,`activate:${s.subject.id}`).ok).toBe(false);expect(s.subject.rotated).toBe(false);expect(s.target.marks.shadow).toBe(marks);expect(s.seat.appliedInfluence).toBe(paid);return s;}const paid=s.seat.appliedInfluence,before=s.engine["markTotal"](s.target,"shadow");activateSpecialist(s);expect(s.engine["markTotal"](s.target,"shadow")).toBe(2*before);expect(s.seat.appliedInfluence-paid).toBe(5*before);
  if(s.peerCard){const c=conflictFor(s.engine,s.target.id);c.won=false;c.status="resolved";const lost=s.catalog.get(s.peerCard.definitionId)!.subtypes.some(t=>/\bLost\b/i.test(t));expect(s.engine["justinBlocksAftermath"](s.peerCard,c)).toBe(lost);if(lost)expect(s.engine["aftermathLegal"](NARN,s.peerCard,c)).toBe(false);}
 }else if(id==="owner:880"){
  const d=s.catalog.get(s.target.definitionId)!;if(d.printedRace==="Drakh"||d.subtypes.includes("Drakh")){expect(specialAction(s,`activate:${s.subject.id}`).ok).toBe(false);expect(s.subject.rotated).toBe(false);}else{const before=s.engine["markTotal"](s.target,"shadow"),own=s.engine["markTotal"](s.subject,"shadow");activateSpecialist(s);expect(s.engine["markTotal"](s.subject,"shadow")).toBe(own+1);expect(s.engine["markTotal"](s.target,"shadow")).toBe(before-1);}expect(s.seat.appliedInfluence).toBe(0);
 }else if(id==="owner:1026"){
  const chosen=s.peerCard&&/babylon 4/i.test((s.catalog.get(s.peerCard.definitionId)!.effectiveTextByRuleset["published-original-v1"]??s.catalog.get(s.peerCard.definitionId)!.printedText).replace(/\s+/g," "))?s.peerCard:s.fallback!,before=s.engine.state.deckOrder[HUMAN].length;retrieveNug(s);expect(s.engine.state.instances[chosen.id].zone).toBe("hand");expect(s.engine.state.deckOrder[HUMAN]).toHaveLength(before-1);if(s.peerCard&&chosen.id!==s.peerCard.id)expect(s.peerCard.zone).toBe("deck");expect(s.subject.rotated).toBe(true);expect(s.seat.appliedInfluence).toBe(0);
 }else{
  activateSpecialist(s);expect(s.target.rotated).toBe(true);expect(cardTextBlanked(s.engine.state,s.target,s.catalog)).toBe(true);s.engine.state.phase="ready";expect(s.engine["hostReadyInfluenceCost"](s.target)).toBe(3);expect(s.seat.appliedInfluence).toBe(0);
 }
 return s;
}
export function probeSpecialistProperty(definition:CardDefinition){
 const s=specialistSetup(definition.id),snapshot=structuredClone(s.engine.snapshot());const run=()=>{if(definition.id==="owner:744")sponsorJustin(s);if(definition.id==="owner:1026")retrieveNug(s);else activateSpecialist(s);return {state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)};};const first=run();expect(first.state).not.toEqual(snapshot);s.engine.restore(snapshot);refreshSpecialist(s);expect(run()).toEqual(first);
}
