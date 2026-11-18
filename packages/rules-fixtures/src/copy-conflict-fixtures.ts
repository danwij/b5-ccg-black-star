import {Engine} from "@b5/engine-kernel";
import {startLeagueAction,LEAGUE} from "./helpers";
import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {getBehavior} from "@b5/card-behaviors";
import {currentAbility} from "@b5/engine-kernel";
import {serviceSetup,put,pick,settle,action,HUMAN,NARN,serviceRestart,chooseAction} from "./ongoing-twenty-fixtures";
import type {ServiceSetup} from "./finite-services-five-fixtures";
import {serviceChoice} from "./finite-services-five-fixtures";

export function copyConflictSetup(id:string,peer?:CardDefinition,threeSeats=false){
 const s=serviceSetup(id,peer);
 if(threeSeats){const subject=structuredClone(s.subject),state=startLeagueAction().snapshot();state.instances[s.subjectId]=subject;s.engine=new Engine(state.matchId,state.manifest,[],1,{catalog:s.catalog},state);for(const seat of s.engine.state.factions){seat.influenceRating=90;seat.appliedInfluence=0;s.engine.state.preferences[seat.seatId]={autoDeclineOptional:false};}}
 for(const [key,ref] of Object.entries({"owner:1250":"conflict.reverse-engineering","owner:1675":"conflict.we-think-alike"}))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.engine.state.pending=null;s.engine.state.phase="action";return s;
}
export function declareCopy(s:ServiceSetup,target:string,destination?:string,restart=false,illegalTarget?:string){
 const engine=s.engine;engine.state.pending=null;engine.state.phase="conflict";engine.state.substep="declare";
 engine.state.cursor=engine["turnOrder"]().indexOf(HUMAN);engine.state.factions.forEach(f=>f.conflictDeclared=false);engine["promptConflict"]();
 pick(s,`declare:${s.subjectId}`,restart);
 if(illegalTarget){const before=structuredClone(s.engine.state.instances),paid=s.seat.appliedInfluence;expect(serviceChoice(s,`${s.definition.id==="owner:1250"?"any-play-target:":"agenda-target:"}${illegalTarget}`,restart).ok).toBe(false);expect(s.engine.state.instances).toEqual(before);expect(s.seat.appliedInfluence).toBe(paid);}
 const targetOption=`${s.definition.id==="owner:1250"?"any-play-target:":"agenda-target:"}${target}`;
 if(s.engine.state.pending?.options.some(o=>o.id===targetOption))pick(s,targetOption,restart);
 else expect(s.engine.state.conflicts.find(c=>c.cardInstanceId===s.subjectId)?.targetCardId).toBe(target);
 if(destination){if(s.engine.state.pending?.resume.flow==="copy-enhancement-destination")pick(s,destination,restart);else expect(s.engine.state.conflicts.find(c=>c.cardInstanceId===s.subjectId)?.copyConflictPlan?.destination).toBe(destination);}
 for(let n=0;n<60&&s.engine.state.phase!=="action";n++){const p=s.engine.state.pending;if(!p)throw Error("Missing native declaration continuation");pick(s,p.options.find(o=>o.id==="decline"||o.id==="pass")?.id??p.options[0].id,restart);}
 expect(s.engine.state.phase).toBe("action");return s.engine.state.conflicts.find(c=>c.cardInstanceId===s.subjectId)!;
}
function resolveCopy(s:ServiceSetup,restart=false,preferred?:string){
 for(let n=0;n<100;n++){
  const c=s.engine.state.conflicts.find(c=>c.cardInstanceId===s.subjectId)!;
  if(c.status==="resolved"&&c.copyConflictDone)return c;
  const p=s.engine.state.pending;if(!p)throw Error(`No native choice before copy resolution: ${s.engine.state.phase}`);
  if(p.resume.flow==="action"){action(s,"pass",p.chooserSeat);continue;}
  pick(s,p.options.find(o=>o.id===preferred)?.id??p.options.find(o=>o.id==="pass"||o.id==="decline")?.id??p.options[0].id,restart);
 }
 throw Error("Copy conflict failed to settle");
}
function supporter(s:ServiceSetup,c:ReturnType<typeof declareCopy>,restart:boolean,lose=false){
 const actor=lose?NARN:HUMAN,card=put(s,actor,s.make("copy-conflict-strength","character",{intrigue:40,psi:40}));
 action(s,`${lose?"oppose":"support"}:${card.id}:${c.id}`,actor);settle(s,restart);
}

export function runCopyConflict(id:string,restart=false,peer?:CardDefinition,mode:"normal"|"donor-leaves"|"destination-leaves"|"lose"|"destiny"|"seeds-return"|"steal"|"treaty"|"lost-sponsor-mark"="normal",setup?:ServiceSetup){
 const s=setup??copyConflictSetup(id,peer,mode==="treaty"),raw=structuredClone(s.catalog.get(id)!);
 let donor:ReturnType<typeof put>,destination:string|undefined,host=s.host,illegalTarget:string|undefined;
 if(id==="owner:1250"){
  const chosen=peer?.primaryType==="enhancement"?peer:s.catalog.get(mode==="treaty"?"owner:337":mode==="destiny"?"owner:354":"owner:1338")!;
  if(peer&&peer.primaryType!=="enhancement")illegalTarget=put(s,NARN,peer,peer.primaryType==="agenda"?"agenda":peer.primaryType==="event"||peer.primaryType==="contingency"||peer.primaryType==="aftermath"?"hand":"support").id;
  if(chosen.id==="owner:337"){
   donor=put(s,NARN,chosen);donor.convertedCardType="enhancement";donor.convertedSubtypes=["Faction"];donor.enhancedFactionSeat=NARN;
   donor.defenseTreaty={generation:donor.entryGeneration,seats:[NARN,LEAGUE],races:["Narn","Non-Aligned"]};destination=`treaty:${NARN}`;
  }else if(chosen.id==="owner:1001"){s.seat.unrest=5;s.other.unrest=5;donor=put(s,NARN,chosen);donor.enhancedFactionSeat=NARN;destination=`seat:${HUMAN}`;}
  else if(chosen.id==="owner:1024"){donor=put(s,NARN,chosen);donor.enhancedFactionSeat=NARN;destination=`seat:${HUMAN}`;}
  else if(chosen.id==="owner:1536"){
   const luis=[...s.catalog.values()].find(d=>d.name==="Luis Santiago")!;host=put(s,HUMAN,luis);const oldHost=put(s,NARN,s.make("copy-prior-ties-host"));donor=put(s,NARN,chosen);donor.attachedTo=oldHost.id;destination=`host:${host.id}`;
  }else if(chosen.id==="owner:315"){
   const vir=[...s.catalog.values()].find(d=>d.primaryType==="character"&&d.name==="Vir Cotto")!,lennier=[...s.catalog.values()].find(d=>d.primaryType==="character"&&d.name==="Lennier")!;
   host=put(s,HUMAN,vir);const oldHost=put(s,NARN,lennier);donor=put(s,NARN,chosen);donor.attachedTo=oldHost.id;destination=`host:${host.id}`;
  }else{
   host=chosen.id==="owner:354"?s.host:put(s,HUMAN,s.make("copy-destination-fleet","fleet",{military:8}));
   const prior=put(s,NARN,s.make("copy-original-host",chosen.id==="owner:354"?"character":"fleet",{military:5,diplomacy:5}));
   donor=put(s,NARN,chosen);donor.attachedTo=prior.id;if(chosen.primaryType==="event")donor.convertedCardType="enhancement";
   destination=`host:${host.id}`;host.marks.destiny=3;prior.marks.destiny=1;
  }
 }else{
  const chosen=peer?.primaryType==="agenda"?peer:s.catalog.get("owner:63")!;
  if(mode==="lost-sponsor-mark")s.host.marks.shadow=1;
  if(chosen.id==="owner:1007")s.seat.psiCorps=true;
  if(chosen.id==="owner:1508")s.seat.drakh=true;
  donor=put(s,NARN,chosen,"agenda");
  if(peer&&peer.primaryType!=="agenda")illegalTarget=put(s,NARN,peer,["event","aftermath","contingency"].includes(peer.primaryType)?"hand":"support").id;
  put(s,HUMAN,s.catalog.get(mode==="seeds-return"?"owner:1313":"owner:42")!,"agenda");
 }
 if(id==="owner:1250"){
  const extraFleet=put(s,NARN,s.make("copy-second-legal-fleet","fleet",{military:6}));
  put(s,HUMAN,s.make("copy-second-destination-fleet","fleet",{military:6}));
  const extra=put(s,NARN,s.catalog.get("owner:498")!);extra.attachedTo=extraFleet.id;
 }
 const oldAgendas=Object.values(s.engine.state.instances).filter(c=>c.controllerSeat===HUMAN&&c.zone==="agenda").map(c=>c.id),beforeMarks=s.engine["factionMarkTotal"](s.seat,"shadow"),beforeCost=s.seat.appliedInfluence;
 const donorDefinition=structuredClone(s.engine["def"](donor)),beforeAbility=currentAbility(s.engine.state,host,s.catalog.get(host.definitionId)!,id==="owner:1250"&&donorDefinition.id==="owner:1338"?"military":"diplomacy",s.catalog);
 const c=declareCopy(s,donor.id,destination,restart,illegalTarget);supporter(s,c,restart,mode==="lose");
 let theftId:string|undefined;
 if(mode==="steal"){
  s.engine.state.instances[s.other.ambassadorInstanceId!].marks.shadow=3;
  theftId=put(s,NARN,s.catalog.get("owner:1544")!,"hand").id;
  const helper=put(s,NARN,s.make("copy-benefit-foreign-support","character",{intrigue:60,psi:60}));
  action(s,`support:${helper.id}:${c.id}`,NARN);settle(s,restart);
 }
 if(mode==="lost-sponsor-mark"){s.engine.state.instances[s.hostId].marks.shadow=0;expect(s.engine["copyAgendaAllowed"](HUMAN,donorDefinition,s.subject)).toBe(false);}
 if(mode==="donor-leaves")s.engine["removeInstance"](s.engine.state.instances[donor.id],"discard",true);
 if(mode==="destination-leaves")s.engine["removeInstance"](s.engine.state.instances[host.id],"discard");
 resolveCopy(s,restart,mode==="seeds-return"?"hand":undefined);
 if(theftId){
  let played=false;
  for(let n=0;n<30&&!played;n++){
   const p=s.engine.state.pending;if(!p)throw Error("Missing native benefit aftermath opportunity");
   const option=p.chooserSeat===NARN?p.options.find(o=>o.id===`aftermath:${theftId}`):undefined;
   if(option){pick(s,option.id,restart);settle(s,restart);played=true;}
   else pick(s,p.options.find(o=>o.id==="pass"||o.id==="decline")?.id??p.options[0].id,restart);
  }
  expect(played).toBe(true);expect(s.engine.state.instances[s.subjectId].controllerSeat).toBe(NARN);
 }
 const subject=s.engine.state.instances[s.subjectId];
 if(mode==="lose"||mode==="destination-leaves"||id==="owner:1250"&&mode==="donor-leaves")expect(subject.copiedCard).toBeUndefined();
 else if(donorDefinition.identityClass!=="multiple")expect(subject.zone).toBe("discard");
 else{
  expect(subject.zone).toBe(id==="owner:1675"?"agenda":"support");
  if(mode==="treaty"){expect(subject.defenseTreaty?.seats).toEqual([HUMAN,NARN]);expect(subject.defenseTreaty?.generation).toBe(subject.entryGeneration);expect(subject.defenseTreaty?.races).toEqual(["Human","Narn"]);expect(s.engine.state.instances[donor.id].defenseTreaty?.seats).toEqual([NARN,LEAGUE]);}expect(subject.definitionId).toBe(id);
  expect(s.engine["def"](subject).name).toBe(donorDefinition.name);expect(s.engine["def"](subject).primaryType).toBe(id==="owner:1675"?"agenda":"enhancement");
  expect(s.engine["behavior"](subject)?.id).toBe(getBehavior(donorDefinition.behaviorRefsByRuleset[s.engine.state.manifest.rulesetId])?.id);
  if(destination?.startsWith("host:"))expect(subject.attachedTo).toBe(host.id);
  if(destination?.startsWith("seat:"))expect(subject.enhancedFactionSeat).toBe(HUMAN);
  for(const old of oldAgendas)expect(s.engine.state.instances[old].zone).toBe(mode==="seeds-return"?"hand":"removed");
  if(donorDefinition.id==="owner:1338"){expect(currentAbility(s.engine.state,s.engine.state.instances[host.id],s.catalog.get(host.definitionId)!,"military",s.catalog)).toBe(beforeAbility+8);expect(s.engine["factionMarkTotal"](s.seat,"shadow")).toBe(beforeMarks);}
  if(donorDefinition.id==="owner:354"){expect(currentAbility(s.engine.state,s.engine.state.instances[host.id],s.catalog.get(host.definitionId)!,"diplomacy",s.catalog)).toBe(beforeAbility+3);}
 }
 expect(s.seat.appliedInfluence).toBe(beforeCost);expect(s.catalog.get(id)!.printedText).toBe(raw.printedText);
 return Object.assign(s,{copyConflictId:c.id,copyDonorId:donor.id,copyDestinationId:host.id});
}
export function propertyCopyConflict(id:string,peer?:CardDefinition){
 const s=copyConflictSetup(id,peer),before=s.engine.snapshot();
 runCopyConflict(id,false,peer,"normal",s);const settled=s.engine.snapshot();
 s.engine.restore(before);runCopyConflict(id,true,peer,"normal",s);
 expect(s.engine.snapshot()).toEqual(settled);return s;
}
