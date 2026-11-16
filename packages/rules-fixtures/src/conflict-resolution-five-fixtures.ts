import {expect} from "vitest";
import {currentAbility,type Engine} from "@b5/engine-kernel";
import type {CardDefinition,AbilityName} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,injectCard} from "./power-basis-card-fixtures";
export const resolutionRefs:Record<string,string>={"owner:89":"conflict.arrest-dissidents","owner:257":"conflict.complete-support","owner:617":"conflict.micro-helper","owner:858":"conflict.make-angry","owner:1405":"conflict.stop-hostilities"};
export const resolutionIds=Object.keys(resolutionRefs);
export function resolutionSetup(id:string,peer?:CardDefinition){
 const s=powerSetup(id,"hand");for(const [id,ref]of Object.entries(resolutionRefs))s.catalog.set(id,{...s.catalog.get(id)!,behaviorRefsByRuleset:{"published-original-v1":ref}});s.definition=s.catalog.get(id)!;s.seat.influenceRating=80;s.other.influenceRating=10;s.host.rotated=false;s.engine.state.conflicts=[];
 const create=(name:string,type:"character"|"fleet"="character")=>{const def:CardDefinition={...s.catalog.get(type==="character"?"fixture.human.diplomat":"fixture.human.cruiser")!,id:name,name,identityKey:name,primaryType:type,printedRace:"Human",printedAbilities:type==="character"?{diplomacy:24,intrigue:12,psi:24,leadership:3}:{military:12},printedMarks:{},boldTraits:[],normalizedTraits:[],behaviorRefsByRuleset:{}};s.catalog.set(def.id,def);return def;};
 const member=injectCard(s.engine,HUMAN,create("resolution-member"),"support"),victim=injectCard(s.engine,HUMAN,create("resolution-victim"),"support"),fleet=injectCard(s.engine,HUMAN,peer?.primaryType==="fleet"?peer:create("resolution-fleet","fleet"),"support");
 const peerCard=peer?.primaryType==="character"?injectCard(s.engine,id==="owner:257"?NARN:HUMAN,peer,"support"):undefined;
 const war={id:`resolution-war-${s.engine.state.nextSerial++}`,kind:"war",parties:[HUMAN,NARN],duringCivilWar:false};
 if(id==="owner:1405"){s.engine.state.relations.push(war);s.seat.influenceRating=10;s.engine.state.babylon5Influence=20;}
 for(const seat of s.engine.state.factions)s.engine.state.preferences[seat.seatId].autoDeclineOptional=false;
 return {...s,member,victim,fleet,peerCard,war,create,conflict:undefined as unknown as Engine["state"]["conflicts"][number]};
}
export type ResolutionSetup=ReturnType<typeof resolutionSetup>;
export function refreshResolution(s:ResolutionSetup){for(const key of ["subject","host","member","victim","fleet","peerCard"] as const){const card=s[key];if(card)(s as any)[key]=s.engine.state.instances[card.id];}s.seat=s.engine.state.factions.find(f=>f.seatId===HUMAN)!;s.other=s.engine.state.factions.find(f=>f.seatId===NARN)!;if(s.conflict)s.conflict=s.engine.state.conflicts.find(c=>c.id===s.conflict.id)!;}
export function resolutionSubmit(s:ResolutionSetup,ids:string|string[]){const p=s.engine.state.pending!;const r=s.engine.apply(p.chooserSeat,{matchId:s.engine.state.matchId,commandId:`resolution-${s.engine.state.nextSerial}-${p.decisionId}`,expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:typeof ids==="string"?[ids]:ids}});refreshResolution(s);return r;}
export function resolutionAction(s:ResolutionSetup,option:string,actor=HUMAN){s.engine.state.pending={decisionId:`resolution-action-${s.engine.state.nextSerial++}`,chooserSeat:actor,kind:"action",optional:false,visibility:"public",prompt:"Action",publicPrompt:"Action",options:[{id:option,label:option}],min:1,max:1,resume:{flow:"action"}};return resolutionSubmit(s,option);}
export function resolutionDeclare(s:ResolutionSetup,race="Narn"){
 s.engine.state.phase="conflict";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.seat.conflictDeclared=false;s.engine["promptConflict"]();must(resolutionSubmit(s,`declare:${s.subject.id}`));
 for(let n=0;n<5;n++){const p=s.engine.state.pending;if(p?.resume.flow==="race-conflict-target")must(resolutionSubmit(s,race));else if(p?.resume.flow==="faction-pair-conflict-target")must(resolutionSubmit(s,p.options[0].id));else break;}
 s.conflict=s.engine.state.conflicts.find(c=>c.cardInstanceId===s.subject.id)!;expect(s.conflict).toBeDefined();
 if(s.conflict.status==="declared"){s.conflict.status="initiated";s.conflict.initiatedTurn=s.engine.state.turn;s.conflict.faceDown=false;s.subject.faceDown=false;s.engine["determineDeclarationConflict"](s.conflict);s.engine["applyInitiationSupport"](s.conflict);}
 s.engine.state.phase="action";s.engine.state.pending=null;
}
export function resolutionJoin(s:ResolutionSetup,id:string){must(resolutionAction(s,`support:${id}:${s.conflict.id}`));for(let i=0;i<5;i++){const p=s.engine.state.pending;if(p?.resume.flow==="participation-ability")must(resolutionSubmit(s,p.options[0].id));else if(p?.resume.flow==="participation-side")must(resolutionSubmit(s,HUMAN));else break;}expect(s.conflict.commitments.some(e=>e.instanceId===id)).toBe(true);}
export function resolutionPrepare(s:ResolutionSetup){resolutionDeclare(s);let member=s.subject.definitionId==="owner:89"?s.fleet:s.member;if(s.subject.definitionId==="owner:617" && s.peerCard){const permitted=["diplomacy","intrigue"].some(a=>resolutionRating(s,s.peerCard!.id,a as AbilityName)>0)||s.catalog.get(s.peerCard.definitionId)!.name==="Underground Telepath"&&resolutionRating(s,s.peerCard.id,"psi")>0;if(permitted){expect(s.engine["canParticipate"](s.peerCard,s.conflict,"support")).toBe(true);member=s.peerCard;}else {expect(resolutionAction(s,`support:${s.peerCard.id}:${s.conflict.id}`).ok).toBe(false);expect(s.conflict.commitments.some(e=>e.instanceId===s.peerCard!.id)).toBe(false);}}resolutionJoin(s,member.id);return member;}
export function resolutionResolve(s:ResolutionSetup){s.engine.state.pending=null;s.engine.state.phase="resolution";s.engine.state.substep="resolve";s.engine.state.cursor=0;s.engine.state.resolutionQueue=[s.conflict.id];s.engine.state.resolvingConflictId=s.conflict.id;s.engine["resolveNextConflict"]();s.engine["pump"]();}
export function resolutionFinish(s:ResolutionSetup,ballot="yes",completeLevel="5",angryIds?:string[]){for(let n=0;n<60;n++){const p=s.engine.state.pending;if(!p)break;
 if(p.resume.flow==="resolution-package"){
  let ids:string[]=p.options.map(o=>o.id);if(p.resume.kind==="arrest-dissidents"){const prefer=s.peerCard&&ids.includes(s.peerCard.id)?s.peerCard.id:s.victim.id;ids=[...new Set([prefer,...ids])].filter(id=>p.options.some(o=>o.id===id)).slice(0,p.min);}else if(p.resume.kind==="complete-support")ids=p.resume.stage==="level"?[completeLevel]:[ids.find(id=>id==="tension:Human->Narn")??ids[0]];else if(angryIds)ids=angryIds;
  must(resolutionSubmit(s,ids));
 }else if(p.resume.flow==="council-vote-order"||p.resume.flow==="discard-command-order")must(resolutionSubmit(s,p.options[0].id));else if(p.resume.flow==="vote")must(resolutionSubmit(s,ballot));else if(p.resume.flow==="response")must(resolutionSubmit(s,"decline"));else break;}}
export function resolutionRating(s:ResolutionSetup,id:string,ability:AbilityName){const c=s.engine.state.instances[id];return currentAbility(s.engine.state,c,s.catalog.get(c.definitionId)!,ability,s.catalog);}
export function probeResolution(definition:CardDefinition,peer?:CardDefinition){
 const s=resolutionSetup(definition.id,peer),id=definition.id,member=resolutionPrepare(s),peerBefore=s.peerCard?resolutionRating(s,s.peerCard.id,"diplomacy"):0;
 if(id==="owner:89"){
  const entry=s.conflict.commitments.find(e=>e.instanceId===s.fleet.id)!;s.engine.state.phase="resolution";s.engine.state.resolvingConflictId=s.conflict.id;const base=resolutionRating(s,s.fleet.id,"military"),race=s.engine["race"](s.fleet);expect(s.engine["contribution"](entry,s.conflict)).toBe(base*(race==="Human"?2:1));
 }
 if(id==="owner:617")expect(s.conflict.commitments.some(e=>e.instanceId===member.id && e.role==="support")).toBe(true);
 resolutionResolve(s);
 if(id==="owner:257"){expect(resolutionRating(s,s.member.id,"diplomacy")).toBe(25);if(s.peerCard)expect(resolutionRating(s,s.peerCard.id,"diplomacy")).toBe(peerBefore+(s.engine["race"](s.peerCard)==="Human"?1:0));}
 resolutionFinish(s);
 expect(s.seat.appliedInfluence).toBe(0);expect(s.conflict.status).toBe("resolved");
 if(id==="owner:89"){
  const count=Math.floor((s.conflict.support-s.conflict.opposition)/20);if(s.peerCard && s.catalog.get(s.peerCard.definitionId)!.printedRace!=="Human")expect(s.peerCard.zone).toBe("support");if(count>0){if(s.peerCard&&s.engine["race"](s.peerCard)==="Human")expect(s.peerCard.zone).toBe("discard");else expect(s.victim.zone).toBe("discard");}else expect(s.victim.zone).toBe("support");expect(s.host.zone).toBe("innerCircle");
 }
 if(id==="owner:257"){expect(s.engine.state.tensions["Human->Narn"]).toBe(5);expect(resolutionRating(s,s.member.id,"diplomacy")).toBe(24);}
 if(id==="owner:617"){expect(s.seat.scheduledInfluence?.some(g=>g.ratingAtEndTurn===s.engine.state.turn)).toBe(true);s.seat.appliedInfluence=17;s.seat.influenceRating=83;s.engine["expireEndOfTurn"]();expect(s.seat.scheduledInfluence?.find(g=>g.turn===s.engine.state.turn+1)?.amount).toBe(83);expect(s.seat.influenceRating).toBe(83);}
 if(id==="owner:858"){expect(s.other.unrest).toBe(2);expect(s.engine.state.tensions["Narn->Human"]).toBe(3);expect(s.seat.unrest).toBe(1);}
 if(id==="owner:1405"){expect(s.engine.state.councilVoteEffect).toBeUndefined();expect(s.engine.state.relations.some(r=>r.id===s.war.id)).toBe(false);expect(s.engine.state.tensions["Human->Narn"]).toBe(1);expect(s.engine.state.tensions["Narn->Human"]).toBe(1);}
 return s;
}
export function probeResolutionProperty(definition:CardDefinition){const id=definition.id,s=resolutionSetup(id),saved=structuredClone(s.engine.snapshot());const run=()=>{const member=resolutionPrepare(s),peerBefore=0;if(id==="owner:617")expect(s.conflict.commitments.some(e=>e.instanceId===member.id && e.role==="support")).toBe(true);
 resolutionResolve(s);
 if(id==="owner:257"){expect(resolutionRating(s,s.member.id,"diplomacy")).toBe(25);if(s.peerCard)expect(resolutionRating(s,s.peerCard.id,"diplomacy")).toBe(peerBefore+(s.engine["race"](s.peerCard)==="Human"?1:0));}
 resolutionFinish(s);if(definition.id==="owner:617")s.engine["expireEndOfTurn"]();for(const f of s.engine.state.factions){expect(f.influenceRating).toBeGreaterThanOrEqual(3);expect(f.appliedInfluence).toBeGreaterThanOrEqual(0);}return structuredClone({state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)});};const expected=run();s.engine.restore(saved);refreshResolution(s);expect(run()).toEqual(expected);}
export {HUMAN,NARN,must,injectCard};
