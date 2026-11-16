import {expect} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import {Engine,currentAbility} from "@b5/engine-kernel";
import type {CardDefinition,CardType} from "@b5/rules-api";
import {responseSetup,respond,restartResponse,chooseAction} from "./aftermath-response-five-fixtures";
import {statPeer} from "./faction-stat-fixtures";
import {targetedSetup,declareTargeted,joinTargeted,resolveTargeted,refreshTargeted,submitTargeted} from "./targeted-conflicts-five-fixtures";
import {HUMAN,NARN,must} from "./helpers";
import {injectCard} from "./card-matrix/inject";
import {OWNER_POOL} from "@b5/card-catalog";
export {HUMAN,NARN,must,respond,restartResponse,chooseAction,statPeer,injectCard,OWNER_POOL,declareTargeted,joinTargeted,resolveTargeted,submitTargeted};
export const resolutionPolicyIds=["owner:300","owner:553","owner:1616","owner:787","owner:485"];
export function resolutionAftermathSetup(id:string,peer?:CardDefinition){
 const s=responseSetup(id,id==="owner:300"&&peer?.primaryType==="character"?peer:undefined);s.conflict.commitments=s.conflict.commitments.filter(e=>e.instanceId===s.host.id);
 if(id==="owner:300"){
  s.host.zone="innerCircle";s.host.loyaltyRace="Human";s.seat.ambassadorInstanceId=s.host.id;s.host.rotated=false;s.host.continuous.push({sourceId:s.host.id,ability:"diplomacy",amount:10,until:"permanent",createsPsi:false});
  const other=statPeer(s,"Narn","character",10,NARN);s.conflict.commitments.push({instanceId:other.id,entryGeneration:other.entryGeneration,seatId:NARN,sideSeat:HUMAN,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"});s.conflict.resolvedSupportBySeat=s.engine["supportProviders"](s.conflict);const seat=s.engine.state.factions.find(f=>f.seatId===NARN)!;s.engine["withConflictBenefit"](s.conflict,()=>s.engine["gainFromSource"](s.subject,seat,1));
 }else if(id==="owner:553"){
  for(const c of Object.values(s.engine.state.instances))if(c.controllerSeat===NARN&&c.zone==="agenda")s.engine["removeInstance"](c,"removed");
  const agenda=injectCard(s.engine,NARN,peer?.primaryType==="agenda"?peer:OWNER_POOL.find(c=>c.id==="owner:1248")!,"agenda");s.host=agenda;s.hostId=agenda.id;s.conflict.initiatorSeat=NARN;s.conflict.won=false;s.conflict.commitments.forEach(e=>{e.role="oppose";e.seatId=HUMAN;});
 }else if(id==="owner:787"){
  for(const c of Object.values(s.engine.state.instances))if(c.controllerSeat===HUMAN&&c.zone==="agenda")s.engine["removeInstance"](c,"removed");
  s.host=injectCard(s.engine,HUMAN,peer?.primaryType==="agenda"?peer:OWNER_POOL.find(c=>c.id==="owner:758")!,"agenda");s.hostId=s.host.id;s.conflict.origin="agenda";s.conflict.cardInstanceId=null;s.conflict.initiatorSeat=HUMAN;s.conflict.won=false;s.conflict.support=3;s.conflict.opposition=14;
  s.conflict.generatedSource=getBehavior(s.catalog.get(s.host.definitionId)!.behaviorRefsByRuleset["published-original-v1"])?.agenda?.declarationConflict?s.engine["conflictSource"](s.host):undefined;
 }else{
  const b4=injectCard(s.engine,HUMAN,OWNER_POOL.find(c=>c.name==="Babylon 4")!,"discard");s.conflict.cardInstanceId=b4.id;s.conflict.behaviorId="conflict.babylon-4";
  for(let i=0;i<5;i++)s.engine.state.conflicts.push({...structuredClone(s.conflict),id:`prior-b4-${i}`,initiatedTurn:i-5,declaredTurn:i-5});
 }
 s.engine.state.resolvingConflictId=s.conflict.id;s.engine.state.resolutionQueue=[s.conflict.id];s.engine.state.cursor=0;s.engine.state.pending=null;return s;
}
export type ResolutionAftermathSetup=ReturnType<typeof resolutionAftermathSetup>;
export function resolutionAftermathChoice(s:ResolutionAftermathSetup,id:string){s.engine.state.pending={decisionId:`resolution-af-${s.engine.state.nextSerial++}`,chooserSeat:HUMAN,kind:"aftermath",optional:false,visibility:"public",prompt:"Aftermath",publicPrompt:"Aftermath",options:[{id,label:id}],min:1,max:1,resume:{flow:"aftermath"}};return respond(s,id);}
export function playResolutionAftermath(s:ResolutionAftermathSetup,restart=false){
 must(resolutionAftermathChoice(s,`aftermath:${s.subject.id}`));for(let i=0;i<12;i++){const p=s.engine.state.pending;if(s.subject.zone==="support" || !p || p.kind==="aftermath" || p.kind==="action")break;if(restart)restartResponse(s);const q=s.engine.state.pending!;must(respond(s,q.resume.flow==="cultural-connection"?"Narn":q.kind==="response"?"decline":s.definition.id==="owner:1616"?`seat:${HUMAN}`:s.host.id));}
 expect(s.subject.zone).toBe("support");return s;
}
export function culturalPurchase(s:ResolutionAftermathSetup){
 s.engine.state.phase="action";s.engine.state.substep="action";s.engine.state.pending=null;
 const target=statPeer(s,"Narn","character",6,HUMAN);s.engine["moveZone"](target,"hand");target.faceDown=true;s.host.rotated=false;const before=s.seat.appliedInfluence;must(chooseAction(s.engine,HUMAN,`sponsor:${target.id}`));if(s.engine.snapshot().pending?.resume.flow==="sponsor-pick")must(respond(s,s.host.id));expect(s.engine.state.instances[target.id].zone).toBe("support");expect(s.seat.appliedInfluence-before).toBe(4);return target;
}
export function useValensWar(s:ResolutionAftermathSetup,elder="shadow",restart=false){must(resolutionAftermathChoice(s,`valens-war:${s.subject.id}`));if(restart)restartResponse(s);must(respond(s,elder));}
export function resolutionConflictSetup(id:string,peer?:CardDefinition){return targetedSetup(id,peer);}
export function runResolutionAftermath(s:ResolutionAftermathSetup){
 if(s.definition.id==="owner:300"){culturalPurchase(s);expect(s.subject.designatedRace).toBe("Narn");expect(s.subject.attachedTo).toBe(s.host.id);}
 else if(s.definition.id==="owner:553"){expect(s.engine["hostTextBlanked"](s.host)).toBe(true);s.engine["removeInstance"](s.host,"discard");expect(s.host.zone).toBe("agenda");const duplicate=injectCard(s.engine,NARN,s.catalog.get(s.host.definitionId)!,"hand");expect(s.engine["canSponsor"](s.engine.state.factions.find(f=>f.seatId===NARN)!,duplicate)).toBe(false);s.subject.suppressed=true;expect(s.engine["hostTextBlanked"](s.host)).toBe(false);}
 else if(s.definition.id==="owner:787"){
  expect(s.subject.attachedTo).toBe(s.host.id);expect(s.subject.discardAtEndOfTurnNumber).toBe(s.engine.state.turn+3);expect(s.engine["agendaConflictBlocked"](s.host)).toBe(false);s.engine.state.turn++;expect(s.engine["agendaConflictBlocked"](s.host)).toBe(true);s.subject.suppressed=true;expect(s.engine["agendaConflictBlocked"](s.host)).toBe(false);s.subject.suppressed=false;
 }
 else{const rating=s.seat.influenceRating;s.engine.state.shadowInfluence=9;useValensWar(s);expect(s.subject.zone).toBe("discard");expect(s.engine.state.shadowInfluence).toBe(4);expect(s.seat.influenceRating).toBe(rating+2);}
}
export function probeResolutionPolicy(d:CardDefinition,peer?:CardDefinition,type?:CardType){
 if(d.id==="owner:485"){
  const s=resolutionConflictSetup(d.id,peer);declareTargeted(s);expect(s.engine["markTotal"](s.host,"doom")).toBe(1);joinTargeted(s);resolveTargeted(s);if(s.catalog.get(s.victim.definitionId)!.printedCost===null){expect(s.victim.zone).toBe("support");expect(s.seat.appliedInfluence).toBe(0);}else{expect(s.victim.zone).toBe("removed");expect(s.seat.appliedInfluence).toBe(s.catalog.get(s.victim.definitionId)!.printedCost);expect(s.conflict.irreversibleEffectReason).toContain("removed");}return s;
 }
 const s=resolutionAftermathSetup(d.id,peer);
 if(d.id==="owner:787" && !s.conflict.generatedSource){expect(resolutionAftermathChoice(s,`aftermath:${s.subject.id}`).ok).toBe(false);expect(s.subject.zone).toBe("hand");const positive=playResolutionAftermath(resolutionAftermathSetup(d.id));runResolutionAftermath(positive);return positive;}
 if(d.id==="owner:553" && peer && (!peer.printedRace || peer.printedRace==="Neutral" || peer.irrevocable)){
  expect(s.engine["aftermathLegal"](HUMAN,s.subject,s.conflict)).toBe(false);expect(resolutionAftermathChoice(s,`aftermath:${s.subject.id}`).ok).toBe(false);expect(s.subject.zone).toBe("hand");expect(s.engine["hostTextBlanked"](s.host)).toBe(false);
  const positive=playResolutionAftermath(resolutionAftermathSetup(d.id));runResolutionAftermath(positive);return positive;
 }
 playResolutionAftermath(s);runResolutionAftermath(s);return s;
}
export function propertyResolutionPolicy(d:CardDefinition){
 if(d.primaryType==="conflict"){
  const s=resolutionConflictSetup(d.id),engine=s.engine,before=engine.snapshot();const run=()=>{declareTargeted(s);joinTargeted(s);resolveTargeted(s);};run();const after={state:engine.snapshot(),h:engine.project(HUMAN),n:engine.project(NARN)};expect(after.state).not.toEqual(before);engine.restore(before);refreshTargeted(s);run();expect(s.engine).toBe(engine);expect({state:engine.snapshot(),h:engine.project(HUMAN),n:engine.project(NARN)}).toEqual(after);const restarted=new Engine(engine.state.matchId,engine.state.manifest,[],1,{catalog:s.catalog},JSON.parse(JSON.stringify(engine.snapshot())));expect(restarted.project(HUMAN)).toEqual(after.h);expect(restarted.project(NARN)).toEqual(after.n);return;
 }
 const s=resolutionAftermathSetup(d.id),engine=s.engine,before=engine.snapshot();const run=()=>{playResolutionAftermath(s);runResolutionAftermath(s);};run();const after={state:engine.snapshot(),h:engine.project(HUMAN),n:engine.project(NARN)};expect(after.state).not.toEqual(before);engine.restore(before);s.subject=engine.state.instances[s.subjectId];s.host=engine.state.instances[s.hostId];s.sponsor=engine.state.instances[s.sponsor.id];s.seat=engine.state.factions.find(f=>f.seatId===HUMAN)!;s.conflict=engine.state.conflicts.find(c=>c.id===s.conflict.id)!;run();expect(s.engine).toBe(engine);expect({state:engine.snapshot(),h:engine.project(HUMAN),n:engine.project(NARN)}).toEqual(after);restartResponse(s);expect(s.engine.project(HUMAN)).toEqual(after.h);expect(s.engine.project(NARN)).toEqual(after.n);
}
export function extraFaction(engine:Engine,id:string,race="Non-Aligned"){
 const base=structuredClone(engine.state.factions[1]);Object.assign(base,{seatId:id,factionId:id,race,originalRace:race,displayName:id,eliminated:false,forfeitCause:null,appliedInfluence:0,influenceRating:20});engine.state.factions.push(base);engine.state.preferences[id]={...engine.state.preferences[HUMAN],autoDeclineOptional:false};engine.state.initiative.push(id);
 const card=injectCard(engine,id,engine["deps"].catalog.get(race==="Non-Aligned"?"fixture.na.drazi":"fixture.narn.ambassador")!,"innerCircle");card.loyaltyRace=race;base.ambassadorInstanceId=card.id;return base;
}
export function twoCulturalRaces(){const s=resolutionAftermathSetup("owner:300"),f=extraFaction(s.engine,"seat-centauri","Centauri"),card=statPeer(s,"Centauri","character",7,f.seatId);s.conflict.commitments.push({instanceId:card.id,entryGeneration:card.entryGeneration,seatId:f.seatId,sideSeat:HUMAN,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"});s.conflict.resolvedSupportBySeat=s.engine["supportProviders"](s.conflict);s.engine["withConflictBenefit"](s.conflict,()=>s.engine["gainFromSource"](s.subject,f,1));return s;}
